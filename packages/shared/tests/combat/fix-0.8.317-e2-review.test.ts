/**
 * 0.8.317 (round 2) — the review round of lane E2 (forced movement fires `moved`, the pre-roll interrupt pass, the
 * dominator's seat, potions in hand, altitude). One `describe` per finding; the reviewer's probes are the scenarios.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-e2-review.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, key, mba, monster, monsterAttack, pc, power, rba, runner, type Runner, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { adjacent, distanceBetween, verticalGap, withinReach } from '../../src/combat/geometry.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { roomClearedCommands } from '../../src/proving/hostLoop.js';
import { mapToBattlefield, type ForgeMapInput } from '../../src/proving/mapToEncounter.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { ceilingAt } from '../../src/combat/engine/altitude.js';
import type { Command, Decision, EncounterEvent, RoomDef, TriggerDef } from '../../src/combat/types.js';

const AB = { str: 16, con: 12, dex: 14, int: 20, wis: 12, cha: 18 };
const card = (over: Partial<PcPowerInput> & { name: string }): PcPowerInput => ({
  id: over.name.toLowerCase().replace(/[^a-z]+/g, '-'), usage: 'encounter', usageRaw: null,
  actionType: 'Standard', attackType: 'Personal', rangeLine: null, keywords: [], className: null, level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
  specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
  secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null, ...over,
} as PcPowerInput);
/** A no-action rider that marks its firing with 1 temp hp on its owner. */
const watcher = (label: string, head: Omit<TriggerDef, 'then' | 'actionCost' | 'label' | 'auto'>): TriggerDef =>
  ({ ...head, then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, actionCost: 'none', label, auto: true });
const fired = (events: EncounterEvent[], label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;
const seqOf = (events: EncounterEvent[], pred: (e: EncounterEvent) => boolean): number[] => events.filter(pred).map(e => e.seq);
const shove = (squares = 1, move: 'push' | 'pull' | 'slide' = 'push'): PowerDef => power({
  id: `pw-${move}-${squares}`, name: `Shove ${move}`, area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'fort', bonus: 30, kind: 'melee' }, hit: [{ kind: 'forcedMove', move, squares, who: 'target' }],
});
const claw = power({ id: 'pw-claw', name: 'Claw', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 10, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }] });

// ── 1 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 1 — a potion off the belt is drawn AND drunk, or refused with nothing spent', () => {
  const potionCard = () => power({ id: 'pot', name: 'Potion of Healing', action: 'minor', usage: { kind: 'consumable', charges: 1 }, kind: 'utility',
    area: { kind: 'personal' } as never, targets: { count: 'self', filter: 'self' } as never,
    effect: [{ kind: 'heal', surge: true, who: 'self', noHitPoints: true }, { kind: 'heal', amount: 10, who: 'self' }] });
  function table(): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40, hp: 10, surges: 6,
        consumables: [{ id: 'pot', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1 }], powers: [mba(8), potionCard()] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }
  const budget = (r: Runner) => { const a = r.at('hero').actions; return [a.standard, a.move, a.minor]; };

  it('the card pressed with no `draw` while the potion is on the belt is REFUSED (it was legal: true beside the reason)', () => {
    const r = table();
    const res = r.tryDo({ type: 'UseItemPower', actorId: 'hero', powerId: 'pot', targetIds: ['hero'] } as Command);
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join('; '), /in hand/);
    assert.deepEqual(budget(r), [1, 1, 1], 'nothing spent');
    assert.equal(r.at('hero').consumables![0].inHand, undefined, 'still on the belt');
  });

  it('only the standard left: draw + drink cannot both be paid — refused, nothing spent, the potion stays on the belt', () => {
    const r = table();
    r.state.combatants.hero.actions.minor = 0; r.state.combatants.hero.actions.move = 0;
    for (const cmd of [
      { type: 'UseItemPower', actorId: 'hero', powerId: 'pot', targetIds: ['hero'], draw: true },
      { type: 'DrinkPotion', actorId: 'hero', consumableId: 'pot', draw: true },
    ] as Command[]) {
      const res = r.tryDo(cmd);
      assert.equal(res.legality.legal, false, cmd.type);
      assert.match(res.legality.reasons.join('; '), /both/);
    }
    const h = r.at('hero');
    assert.deepEqual(budget(r), [1, 0, 0]);
    assert.equal(h.hp, 10);
    assert.equal(h.consumables![0].inHand, undefined);
    assert.equal(h.consumables![0].uses, 1);
  });

  it('dazed (one action a turn): refused the same way, and the one action is still there', () => {
    const r = table();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'eont' } } as Command);
    for (const cmd of [
      { type: 'UseItemPower', actorId: 'hero', powerId: 'pot', targetIds: ['hero'], draw: true },
      { type: 'DrinkPotion', actorId: 'hero', consumableId: 'pot', draw: true },
    ] as Command[]) assert.equal(r.tryDo(cmd).legality.legal, false, cmd.type);
    assert.equal(r.at('hero').history.actionsTakenThisTurn ?? 0, 0, 'no action was taken');
    assert.equal(r.at('hero').hp, 10);
  });

  it('the potion the delve hands out after a room (hostLoop) lands on the BELT, and a drink of it asks for the draw', () => {
    const r = table();
    const cmds = roomClearedCommands(r.state, { tier: 'heroic' as never, rooms: ['room-1'], restsRemaining: 0, potionRooms: [1] }, 1);
    const grant = cmds.find(c => c.type === 'GrantItem') as Extract<Command, { type: 'GrantItem' }>;
    assert.ok(grant && grant.consumable.inHand === undefined, 'granted onto the belt');
    r.do(grant);
    assert.equal(r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: grant.consumable.id } as Command).legal, false, 'not from the belt without the draw');
    assert.equal(r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: grant.consumable.id, draw: true } as Command).legal, true);
  });

  it('with the actions for both, one press takes it out (a minor) and drinks it (the move stands in for the minor)', () => {
    const r = table();
    const events = r.do({ type: 'UseItemPower', actorId: 'hero', powerId: 'pot', targetIds: ['hero'], draw: true } as Command);
    assert.ok(evs(events, 'Note').some(n => /takes the Potion of Healing out/.test(n.text)));
    assert.ok(r.at('hero').hp > 10, 'drunk');
    assert.deepEqual(budget(r), [1, 0, 0], 'the standard is left');
  });
});

// ── 2 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 2 — a seat\'s interrupt before the first roll parks the attack (autoPlayerReactions false)', () => {
  const respect = compilePcPower(card({ name: 'Demand Respect', actionType: 'Immediate Interrupt', attackType: 'Close', rangeLine: 'Close burst 10',
    keywords: ['Divine', 'Radiant', 'Implement'], className: 'Paladin', level: 7, target: 'The triggering enemy in burst', attackLine: 'Charisma vs. Will',
    triggerLine: 'An enemy makes an attack that does not include you as a target',
    hitLine: '2d10 + Charisma modifier radiant damage, and you knock the target prone. The target is also blinded until the end of your next turn.' }),
    { level: 7, abilities: AB });
  function table(): Runner {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [claw], maxHp: 200 }),
      pc('paladin', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 5, powers: [respect.def], controller: 'player:u' }),
      pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 4, controller: 'player:v', maxHp: 40 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    return r;
  }

  it('the window opens and the claw WAITS — nothing is rolled against the ally yet', () => {
    const r = table();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-claw', targetIds: ['ally'] } as Command);
    assert.equal(r.state.suspended?.kind, 'attack', 'the attack is parked');
    assert.equal(evs(events, 'AttackResolved').length, 0, 'no swing yet');
    const d = r.state.pendingDecisions.find(x => x.forId === 'paladin');
    assert.ok(d && d.kind === 'reaction' && d.phase === 'interrupt');
  });

  it('answered, the paladin\'s attack lands FIRST, then the claw resumes (prone and blinded)', () => {
    const r = table();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-claw', targetIds: ['ally'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.forId === 'paladin') as Extract<Decision, { kind: 'reaction' }>;
    r.d20(18, 15);
    const events = r.do({ type: 'Interrupt', actorId: 'paladin', decisionId: d.id, powerId: d.options[0].powerId } as Command);
    const resolved = evs(events, 'AttackResolved');
    const byPaladin = seqOf(events, e => e.body.type === 'AttackResolved' && (e.body as { attackerId: string }).attackerId === 'paladin');
    const byBrute = seqOf(events, e => e.body.type === 'AttackResolved' && (e.body as { attackerId: string }).attackerId === 'brute');
    assert.ok(byPaladin.length === 1 && byBrute.length === 1, JSON.stringify(resolved));
    assert.ok(byPaladin[0] < byBrute[0], 'the interrupt resolves before the triggering attack');
    assert.equal(r.state.suspended, null);
    const brute = r.at('brute');
    assert.ok(brute.conditions.some(c => c.kind === 'prone') && brute.conditions.some(c => c.kind === 'blinded'));
  });

  it('declined (or lapsed), the claw resumes and resolves', () => {
    const r = table();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-claw', targetIds: ['ally'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.forId === 'paladin')!;
    const events = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
    assert.equal(evs(events, 'AttackResolved').filter(a => a.attackerId === 'brute').length, 1);
    assert.equal(r.state.suspended, null);
  });

  it('the mark\'s own interrupt pass parks the same way (a seat\'s "marked enemy attacks another" interrupt)', () => {
    const fury: TriggerDef = { when: 'markedEnemyAttacksOther', who: 'marked', filter: { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true },
      then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, actionCost: 'immediateInterrupt', auto: false, label: 'Fury', feature: 'furyTest' };
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [claw], maxHp: 200 }),
      pc('warden', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 5, triggers: [fury], controller: 'player:u' }),
      pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 4, controller: 'player:v', maxHp: 40 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'brute', effect: { kind: 'mark', duration: 'eont', who: 'target' }, sourceId: 'warden' } as Command);
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-claw', targetIds: ['ally'] } as Command);
    assert.equal(r.state.suspended?.kind, 'attack');
    assert.equal(evs(events, 'AttackResolved').length, 0);
  });
});

// ── 3 + 4 ───────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 3 — a forced `moved` names nobody as its counterpart (the pusher rides `movedBy`)', () => {
  it('an owner\'s own "whenever you move" answers the push aimed at nobody, not at the pusher', () => {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [shove(1)] }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, triggers: [watcher('AnyMove', parseTriggerText('Whenever you move')!)] }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-push-1', targetIds: ['hero'] } as Command);
    const f = evs(events, 'TriggerFired').find(e => e.label === 'AnyMove');
    assert.ok(f, 'forced movement is movement (the decision the maintainer may reverse)');
    assert.equal(f!.againstId, null, 'aimed at nobody — it was the pusher');
  });
});

describe('review 4 — every "moves" head keeps the qualifiers it prints', () => {
  const tumbling = compilePcPower(card({ name: 'Tumbling Trample', actionType: 'Free', attackType: 'Melee', rangeLine: 'Melee 1', level: 12,
    keywords: ['Martial'], target: 'The triggering enemy', triggerLine: 'You move out of a square occupied by an enemy',
    effectLine: 'You push the target 2 squares and knock it prone.' }), { level: 12, abilities: AB });

  it('Tumbling Trample is the step OUT of an enemy\'s square — never a push', () => {
    assert.equal(tumbling.def.trigger?.when, 'movedThroughEnemy');
    assert.equal(tumbling.def.trigger?.filter?.outOfEnemySquare, true);
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [shove(1)], maxHp: 80 }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, powers: [mba(8), tumbling.def] }),
    ] }));
    r.start();
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-push-1', targetIds: ['hero'] } as Command);
    assert.equal(fired(events, 'Tumbling Trample'), 0, 'being pushed is not moving out of an enemy\'s square');
    assert.equal(r.at('brute').conditions.some(c => c.kind === 'prone'), false);
  });

  it('... and moving THROUGH the brute, the push lands on it as the hero steps out of its square', () => {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, powers: [mba(8), tumbling.def], speed: 6 }),
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 80 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'passThroughEnemies', perTurn: 1, duration: 'eont', who: 'self' } } as Command);
    r.d20(1); // the brute's opportunity attack misses
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(5, 5), cell(6, 5)], mode: 'walk' } as Command);
    assert.equal(fired(events, 'Tumbling Trample'), 1);
    assert.equal(evs(events, 'TriggerFired').find(e => e.label === 'Tumbling Trample')!.againstId, 'brute');
    assert.ok(r.at('brute').conditions.some(c => c.kind === 'prone'), 'knocked prone');
  });

  it('Shadow Walk is "during your turn": pushed 3 squares on the enemy\'s turn it conceals nothing', () => {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [shove(3)] }),
      pc('warlock', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, className: 'warlock', features: ['Shadow Walk'] } as never),
    ] }));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-push-3', targetIds: ['warlock'] } as Command);
    assert.equal(r.at('warlock').conditions.some(c => c.kind === 'concealed'), false);
  });

  it('"When you move using a move action" answers the Move command, not a shift a standard-action power makes', () => {
    const step = power({ id: 'pw-step', name: 'Sidestep Strike', kind: 'utility', action: 'standard', area: { kind: 'personal' } as never,
      targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'shift', squares: 2, who: 'self', destination: 'awayFromEnemies' }] });
    const t = parseTriggerText('When you move using a move action')!;
    assert.equal(t.filter?.moveAction, true);
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [mba(8), step], triggers: [watcher('MoveAct', t)] }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    assert.equal(fired(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-step' } as Command), 'MoveAct'), 0);
    assert.equal(fired(r.do({ type: 'Move', actorId: 'hero', path: [cell(r.at('hero').pos.x + 1, r.at('hero').pos.y)], mode: 'walk' } as Command), 'MoveAct'), 1);
  });

  it('"You teleport using a swordmage power" (Arcane Transport) answers only a swordmage power\'s teleport', () => {
    const t = parseTriggerText('You teleport using a swordmage power')!;
    assert.deepEqual(t.filter?.powerClass, ['swordmage']);
    const blink = (className: string) => power({ id: `pw-blink-${className}`, name: `Blink ${className}`, kind: 'utility', action: 'move', className,
      area: { kind: 'personal' } as never, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'teleport', squares: 3, who: 'self' }] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [mba(8), blink('Swordmage'), blink('Wizard')], triggers: [watcher('Transport', t)] }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    assert.equal(fired(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-blink-Wizard' } as Command), 'Transport'), 0);
    r.state.combatants.hero.actions.move = 1;
    r.state.combatants.hero.pos = { x: 5, y: 5, elev: 0 }; // (the engine's pick for the first blink was a corner)
    assert.equal(fired(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-blink-Swordmage' } as Command), 'Transport'), 1);
  });

  it('"An enemy adjacent to you moves" is judged where the move BEGAN', () => {
    const t = parseTriggerText('An enemy adjacent to you moves.')!;
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 1, triggers: [watcher('Leave', t)] }),
      monster('near', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20 }),
      monster('far', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 10 }),
    ] }));
    r.start();
    r.d20(1);
    assert.equal(fired(r.do({ type: 'Move', actorId: 'near', path: [cell(7, 5), cell(8, 5)], mode: 'walk' } as Command), 'Leave'), 1, 'it was adjacent, and walked away');
    r.endTurn();
    assert.equal(fired(r.do({ type: 'Move', actorId: 'far', path: [cell(11, 5), cell(10, 5), cell(9, 5), cell(8, 5), cell(7, 5), cell(6, 4)], mode: 'walk' } as Command), 'Leave'), 0, 'it ENDED adjacent, from far away');
  });

  it('monster heads keep their own-name qualifiers, or fail loud', () => {
    assert.deepEqual(parseTriggerText('An enemy adjacent to the skulker moves.', 'Gremlin Skulker')?.filter, { adjacent: true });
    assert.deepEqual(parseTriggerText('An enemy marked by the klurichir moves.', 'Klurichir')?.filter, { onlyIfMarkedByMe: true });
    assert.deepEqual(parseTriggerText('A creature marked by the giant and within its reach willingly moves.', 'Stone Giant')?.filter,
      { withinOwnerReach: true, onlyIfMarkedByMe: true, willingOnly: true });
    assert.deepEqual(parseTriggerText('An enemy marked by the warder ends its move.', 'Banderhobb Warder')?.filter, { onlyIfMarkedByMe: true, willingOnly: true });
    assert.equal(parseTriggerText('An enemy adjacent to you and within 3 squares of the protector moves.', 'you'), null, 'a range to somebody else: not automated');
    assert.deepEqual(parseTriggerText('An enemy within 5 squares of you that you can see moves willingly.')?.filter, { range: 5, seesSubject: true, willingOnly: true });
    assert.equal(parseTriggerText('When you move as part of using a ranger attack power'), null, 'a qualifier the grammar cannot check: not automated');
    assert.equal(parseTriggerText('When you teleport due to your aegis of assault class feature'), null, 'Shadowed Aegis: not automated rather than every teleport');
    // Defensive Shift: "The first time you shift on each of your turns" — the owner's turn, once per turn.
    const ds = parseTriggerText('when you shift on each of your turns')!;
    assert.deepEqual(ds.filter, { moveMode: ['shift'], ownTurn: true });
  });

  it('a readied "enemy moves" set off by an ally\'s push mid-attack waits for the swing, and the readier goes before the ally', () => {
    const bow = rba(12);
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('archer', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, powers: [bow] }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 15, powers: [shove(1)] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'Ready', actorId: 'archer', trigger: 'enemyMoves', powerId: bow.id, targetIds: ['orc'] } as Command);
    r.endTurn();
    assert.equal(r.turn(), 'fighter');
    r.d20(18, 18);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-push-1', targetIds: ['orc'] } as Command);
    const pushed = seqOf(events, e => e.body.type === 'ForcedMoved');
    const fighterDone = seqOf(events, e => e.body.type === 'AttackResolved' && (e.body as { attackerId: string }).attackerId === 'fighter');
    const archerDeclared = seqOf(events, e => e.body.type === 'AttackDeclared' && (e.body as { attackerId: string }).attackerId === 'archer');
    assert.equal(evs(events, 'ReadiedTriggered').length, 1, 'forced movement is movement: the readied action goes off (RAW; reversible)');
    assert.ok(archerDeclared.length === 1 && archerDeclared[0] > pushed[0] && archerDeclared[0] > fighterDone[0], 'after the swing that pushed');
    assert.deepEqual(r.state.order, ['archer', 'fighter', 'orc'], 'before the fighter (whose turn it happened on), not a second turn this round');
    assert.equal(r.turn(), 'fighter');
  });

  it('... and a window the readied attack opens parks both attacks; the outer one finishes after', () => {
    const bow = rba(12);
    const lucky: TriggerDef = { when: 'madeAttackRoll', who: 'self', then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'free', auto: false, label: 'Lucky', feature: 'luckyTest' };
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('archer', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, powers: [bow], triggers: [lucky], controller: 'player:a' }),
      pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 15, powers: [shove(1)], controller: 'brain' }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'Ready', actorId: 'archer', trigger: 'enemyMoves', powerId: bow.id, targetIds: ['orc'] } as Command);
    r.endTurn();
    r.d20(18, 2); // the shove hits; the readied shot rolls a 2 — the archer's reroll window opens
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-push-1', targetIds: ['orc'] } as Command);
    const sus = r.state.suspended;
    assert.equal(sus?.kind, 'attack');
    assert.ok(sus && sus.kind === 'attack' && sus.parent?.kind === 'attack', 'the fighter\'s attack is the parked parent');
    assert.equal(evs(events, 'AttackResolved').filter(a => a.attackerId === 'archer').length, 0);
    const d = r.state.pendingDecisions.find(x => x.forId === 'archer')!;
    r.d20(3);
    const after = r.do({ type: 'DeclineReaction', actorId: 'archer', decisionId: d.id } as Command);
    assert.equal(evs(after, 'AttackResolved').filter(a => a.attackerId === 'archer').length, 1);
    assert.equal(r.state.suspended, null, 'everything resumed and finished');
  });
});

// ── 5 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 5 — Snagging Grip is judged from the square the owner was pushed FROM', () => {
  const head = parseTriggerText('An enemy adjacent to you knocks you prone or forces you to move')!;
  for (const move of ['push', 'slide'] as const) {
    it(`the adjacent brute's ${move} offers it`, () => {
      const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
        monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [shove(1, move)], maxHp: 80 }),
        pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, triggers: [watcher('Snag', head)] }),
      ] }));
      r.start();
      r.d20(18);
      const events = r.do({ type: 'Attack', actorId: 'brute', powerId: `pw-${move}-1`, targetIds: ['fighter'] } as Command);
      assert.equal(evs(events, 'ForcedMoved').length, 1);
      assert.equal(fired(events, 'Snag'), 1);
    });
  }
  it('an ally\'s slide is not an enemy forcing you to move', () => {
    const slide = power({ id: 'pw-ally-slide', name: 'Guiding Slide', area: { kind: 'melee', reach: 1 }, kind: 'utility', targets: { count: 'one', filter: 'ally' },
      effect: [{ kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' }] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('warlord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [slide], controller: 'brain' }),
      pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, triggers: [watcher('Snag', head)] }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const events = r.do({ type: 'UsePower', actorId: 'warlord', powerId: 'pw-ally-slide', targetIds: ['fighter'] } as Command);
    assert.equal(evs(events, 'ForcedMoved').length, 1);
    assert.equal(fired(events, 'Snag'), 0);
  });
});

// ── 6 + 7 + 8 ───────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 6 — a creature is as tall as it is wide: Large 2, Huge 3', () => {
  it('a Large reach-1 ogre beside a hero 2 up reads distance 1; a Medium orc does not reach', () => {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20 }),
      monster('ogre', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 80, size: 'large' }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 2;
    const [h, ogre, orc] = [r.at('hero'), r.at('ogre'), r.at('orc')];
    assert.equal(ogre.sizeCells, 2);
    assert.equal(verticalGap(ogre, h), 1);
    assert.equal(distanceBetween(ogre, h), 1);
    assert.equal(withinReach(ogre, h, 1), true);
    assert.equal(adjacent(ogre, h), true);
    assert.equal(withinReach(orc, h, 1), false);
    r.state.combatants.hero.altitude = 3;
    assert.equal(withinReach(r.at('ogre'), r.at('hero'), 1), false);
  });

  it('an opportunity attack reaches as far up as its reach: a flyer 1 up leaving the ogre provokes, one 3 up does not', () => {
    const build = (alt: number) => {
      const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
        pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, speeds: { fly: 6 } } as never),
        monster('ogre', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 80, size: 'large' }),
      ] }));
      r.start();
      r.state.combatants.hero.altitude = alt;
      return r;
    };
    r1: {
      const r = build(1);
      r.d20(1);
      const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(8, 5), cell(9, 5)], mode: 'fly' } as Command);
      assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'ogre'));
      break r1;
    }
    const r3 = build(3);
    const events3 = r3.do({ type: 'Move', actorId: 'hero', path: [cell(8, 5), cell(9, 5)], mode: 'fly' } as Command);
    assert.equal(evs(events3, 'OAProvoked').length, 0);
  });

  it('an area takes the whole column: an ogre\'s close burst 1 reaches a hero 2 up (its head is at 1), a Medium user\'s does not', () => {
    const stomp = power({ id: 'pw-stomp', name: 'Stomp', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 5, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('ogre', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 80, size: 'large', powers: [stomp] }),
      monster('imp', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 10, powers: [stomp] }),
      pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 1 }),
      pc('buddy', { pos: { x: 10, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 2;
    r.state.combatants.buddy.altitude = 2;
    assert.deepEqual(r.check({ type: 'Attack', actorId: 'ogre', powerId: 'pw-stomp' } as Command).preview?.legalTargets, ['hero']);
    assert.deepEqual(r.check({ type: 'Attack', actorId: 'imp', powerId: 'pw-stomp' } as Command).preview?.legalTargets ?? [], []);
  });
});

describe('review 7 — an area burst centred on a flyer bursts up where it is; the brain goes after what it can hit', () => {
  const fireball = power({ id: 'pw-ball', name: 'Ball', area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'ref', bonus: 5, kind: 'area' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
  it('a burst 1 centred on a hero 2 and 3 up catches it (and not the friend on the ground beside it)', () => {
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('mage', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [fireball] }),
      pc('hero', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 1 }),
      pc('friend', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    for (const alt of [2, 3]) {
      r.state.combatants.hero.altitude = alt;
      const leg = r.check({ type: 'Attack', actorId: 'mage', powerId: 'pw-ball', origin: { x: 6, y: 6 }, cells: [{ x: 6, y: 6 }] } as Command);
      assert.deepEqual(leg.preview?.legalTargets, ['hero'], `altitude ${alt}`);
    }
    // Centred on an empty square the burst is on the ground there.
    const ground = r.check({ type: 'Attack', actorId: 'mage', powerId: 'pw-ball', origin: { x: 7, y: 7 }, cells: [{ x: 7, y: 7 }] } as Command);
    assert.deepEqual(ground.preview?.legalTargets, ['friend']);
  });

  it('a close burst comes from the user\'s own height: a hovering mage 3 up does not catch the ground', () => {
    const nova = power({ id: 'pw-nova', name: 'Nova', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 5, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('mage', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [nova] }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.state.combatants.mage.altitude = 3;
    assert.deepEqual(r.check({ type: 'Attack', actorId: 'mage', powerId: 'pw-nova' } as Command).preview?.legalTargets ?? [], []);
  });

  it('a flying monster beside a hero hovering 2 up climbs into reach and swings', () => {
    const slam = monsterAttack('Slam', 12, 'ac', '6', { id: 'slam', basic: 'melee' });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('harpy', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [slam], speeds: { fly: 6 } } as never),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 2;
    const first = nextCommand(r.state, 'harpy', mulberry32(3));
    assert.equal(first?.command.type, 'ChangeAltitude', JSON.stringify(first));
    r.do(first!.command);
    const second = nextCommand(r.state, 'harpy', mulberry32(3));
    assert.equal(second?.command.type, 'Attack', JSON.stringify(second));
    assert.equal(r.check(second!.command).legal, true);
  });

  it('a monster that cannot reach a hovering hero goes after one it can, or shoots', () => {
    const slam = monsterAttack('Slam', 12, 'ac', '6', { id: 'slam', basic: 'melee' });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [slam] }),
      pc('flyer', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1 }),
      pc('walker', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.state.combatants.flyer.altitude = 2;
    const step = nextCommand(r.state, 'brute', mulberry32(3));
    assert.ok(step, 'it does not idle');
    const cmd = step!.command;
    const aimedAtWalker = (cmd.type === 'Charge' && cmd.targetId === 'walker')
      || (cmd.type === 'Move' && Math.abs(cmd.path.at(-1)!.x - 12) <= 1)
      || (cmd.type === 'Attack' && (cmd.targetIds ?? []).includes('walker'));
    assert.ok(aimedAtWalker, `it goes after the walker it can hit: ${JSON.stringify(cmd)}`);
    // With a ranged power it shoots the hoverer from where it stands.
    const r2 = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('archer', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [slam, monsterAttack('Shortbow', 12, 'ac', '6', { id: 'bow', basic: 'ranged', area: { kind: 'ranged', range: 10 } })] }),
      pc('flyer', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r2.start();
    r2.state.combatants.flyer.altitude = 2;
    const shot = nextCommand(r2.state, 'archer', mulberry32(3));
    assert.equal(shot?.command.type, 'Attack', JSON.stringify(shot));
    assert.equal((shot!.command as Extract<Command, { type: 'Attack' }>).powerId, 'bow');
  });
});

describe('review 8 — painted elevation counts, and the refusal says it is the height', () => {
  const bolt = (range: number) => power({ id: `pw-bolt-${range}`, name: `Bolt ${range}`, area: { kind: 'ranged', range }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ref', bonus: 5, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
  it('ranged 3 at an orc on a 4-high ledge 3 squares away is refused, naming the height; ranged 5 reaches it', () => {
    const r = runner(encounter({ battlefield: arena(16, 16, { elevation: { [key(8, 5)]: 4 } }), combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [bolt(3), bolt(5)] }),
      monster('orc', { pos: { x: 8, y: 5, elev: 4 }, initiativeBonus: 1, maxHp: 80 }),
    ] }));
    r.start();
    const short = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt-3', targetIds: ['orc'] } as Command);
    assert.equal(short.legal, false);
    assert.match(short.reasons.join('; '), /4 squares up, and the height counts/);
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt-5', targetIds: ['orc'] } as Command).legal, true);
  });
});

// ── 9 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 9 — landing clears the flight', () => {
  it('climb, land, knocked prone on the ground: no fall', () => {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [mba(8)], speeds: { fly: 6 } } as never),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 2 } as Command);
    assert.equal(r.at('hero').moveMode, 'fly');
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 0 } as Command);
    assert.equal(r.at('hero').moveMode, 'ground');
    const hp = r.at('hero').hp;
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } } as Command);
    assert.equal(evs(events, 'Fell').length, 0);
    assert.equal(r.at('hero').hp, hp);
  });
});

// ── 10 + 11 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 10/11 — the dominated creature: its conditions shape the choice, and only its dominator commands it', () => {
  const slam = monsterAttack('Slam', 12, 'ac', '6', { id: 'slam', basic: 'melee' });
  function table(opts: { prone?: boolean; condition?: 'immobilized' | 'slowed' } = {}): Runner {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u' }),
      monster('beast', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [slam] }),
      monster('goblin', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'druid' } as Command);
    if (opts.prone) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'knockProne' } } as Command);
    if (opts.condition) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'condition', condition: opts.condition, duration: 'saveEnds' } } as Command);
    r.endTurn();
    return r;
  }
  const windowOf = (r: Runner) => r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'dominatedAction' }> => d.kind === 'dominatedAction')!;
  const reach = (r: Runner, cells: Array<{ x: number; y: number }>) => Math.max(...cells.map(c => Math.max(Math.abs(c.x - r.at('beast').pos.x), Math.abs(c.y - r.at('beast').pos.y))));

  it('prone, it crawls: only the squares half its speed reaches are lit, and a tap there crawls it', () => {
    const r = table({ prone: true });
    const w = windowOf(r);
    assert.ok(w.moveCells.length > 0 && w.moveCells.length < 117);
    assert.ok(reach(r, w.moveCells) <= 3, 'speed 6 → a crawl of 3');
    assert.ok(w.options.some(o => o.key === 'standUp'));
    const to = w.moveCells[0];
    r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: to } as Command);
    assert.deepEqual({ x: r.at('beast').pos.x, y: r.at('beast').pos.y }, { x: to.x, y: to.y });
    assert.ok(r.at('beast').conditions.some(c => c.kind === 'prone'), 'crawled, still prone');
  });

  it('immobilized, nothing is lit; slowed, 2 squares', () => {
    assert.equal(windowOf(table({ condition: 'immobilized' })).moveCells.length, 0);
    const slowed = table({ condition: 'slowed' });
    assert.ok(reach(slowed, windowOf(slowed).moveCells) <= 2);
  });

  it('a pick the rules refuse is refused before anything is spent: the window stays open, the turn is not used up', () => {
    const r = table({ prone: true });
    const w = windowOf(r);
    const before = { ...r.at('beast').actions }; // one action (dominated counts as dazed for the budget)
    const res = r.tryDo({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: { x: 14, y: 5 } } as Command);
    assert.equal(res.legality.legal, false);
    assert.ok(r.state.pendingDecisions.some(d => d.id === w.id), 'the window is still open');
    const b = r.at('beast').actions;
    assert.deepEqual([b.standard, b.move, b.minor], [before.standard, before.move, before.minor]);
    assert.ok(b.standard > 0, 'its one action is still there');
    // …and a pick it CAN take (stand up) still works afterwards.
    r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'standUp' } as Command);
    assert.equal(r.at('beast').conditions.some(c => c.kind === 'prone'), false);
  });

  it('the host\'s own seat cannot command its dominated hero; the brain\'s pick (byDominator) can', () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      monster('vampire', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 20 }),
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, controller: 'host' }),
      pc('friend', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 5, controller: 'player:v', maxHp: 60 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'vampire' } as Command);
    r.endTurn();
    assert.equal(r.turn(), 'hero');
    const own = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['friend'] } as Command);
    assert.equal(own.legal, false);
    assert.match(own.reasons.join('; '), /dominated — its dominator chooses its action/);
    const step = nextCommand(r.state, 'hero', mulberry32(1));
    assert.ok(step, 'the brain plays the dominator');
    assert.equal(r.check(step!.command).legal, true);
  });

  it('the answer passes the suspension gate, but the creature does not act while another window is parked', () => {
    const r = table({ prone: true });
    const w = windowOf(r);
    r.state.suspended = { kind: 'trigger', decisionId: 'dc-parked' } as never;
    const pick = r.check({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'standUp' } as Command);
    assert.equal(pick.legal, false);
    assert.match(pick.reasons.join('; '), /another window is still open/);
    assert.equal(r.check({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'none' } as Command).legal, true, 'not the generic "a decision is pending" refusal');
  });

  it('answering the dominator\'s window leaves another seat\'s open reaction window alone', () => {
    const r = table();
    const w = windowOf(r);
    const other: Decision = { id: 'dc-other', kind: 'reaction', forId: 'druid', trigger: 'moved', options: [{ powerId: 'x', label: 'X', actionCost: 'immediateReaction' }], subjectId: 'goblin', phase: 'reaction', defaultChoice: 'decline' } as Decision;
    r.state.pendingDecisions.push(other);
    r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'none' } as Command);
    assert.ok(r.state.pendingDecisions.some(d => d.id === 'dc-other'), 'not defaulted away');
  });
});

// ── 12 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 12 — `null` is open sky, end to end', () => {
  const map = (rooms: ForgeMapInput['rooms'], ceiling?: number | null): ForgeMapInput => ({
    width: 8, height: 4, cellSize: 64, tiles: {}, walls: [], doors: [], tokens: [], rooms, ...(ceiling !== undefined ? { ceiling } : {}),
  });
  it('a room that says null stays open sky though the corridors have a ceiling', () => {
    const { battlefield } = mapToBattlefield(map([{ id: 1, cells: ['0,0', '1,0'], ceiling: null }, { id: 2, cells: ['4,0', '5,0'] }]));
    assert.equal(battlefield.rooms.find(r => r.id === 'room-1')!.ceiling, null);
    assert.equal(battlefield.rooms.find(r => r.id === 'room-2')!.ceiling, 4, 'an indoor room that names no height');
    assert.equal(battlefield.ceiling, 4, 'corridors are indoors while any room is');
    const state = encounter({ battlefield: { ...battlefield, rooms: battlefield.rooms.map(r => ({ ...r, status: 'alerted' as const })) as RoomDef[] }, combatants: [pc('hero', { pos: { x: 0, y: 0, elev: 0 } })] });
    const ctx = new Ctx(state, { die: () => 1 }, 0);
    assert.equal(ceilingAt(ctx, state.combatants.hero, { x: 0, y: 0 }), Infinity);
    assert.equal(ceilingAt(ctx, state.combatants.hero, { x: 4, y: 0 }), 4);
    assert.equal(ceilingAt(ctx, state.combatants.hero, { x: 7, y: 3 }), 4, 'a corridor square');
  });
  it('every room open sky (or the map saying so) leaves the corridors open too', () => {
    assert.equal(mapToBattlefield(map([{ id: 1, cells: ['0,0'], ceiling: null }])).battlefield.ceiling, null);
    assert.equal(mapToBattlefield(map([{ id: 1, cells: ['0,0'] }], null)).battlefield.ceiling, null);
    assert.equal(mapToBattlefield(map([{ id: 1, cells: ['0,0'] }], 6)).battlefield.ceiling, 6);
  });
});

// ── 13 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 13 — Levitate: the height is the seat\'s, up to 4, and the Sustain Move keeps it up', () => {
  const LEVITATE = card({ name: 'Levitate', usage: 'daily', actionType: 'Move', attackType: 'Personal', keywords: ['Arcane'], className: 'Wizard',
    effectLine: 'You can move 4 squares vertically and remain there, hovering above the ground. While aloft, you are unsteady, taking a –2 penalty to AC and Reflex defense. If some effect, such as a pit opening below you, causes you to be more than 4 squares above the ground, you drop down to 4 squares above the ground. You do not take damage from such a fall. When the levitation ends, you descend to the ground without taking falling damage.',
    sustainLine: 'Sustain Move: You move up to 3 squares up or down or 1 square horizontally, and you hover there until the end of your next turn. You cannot go higher than 4 squares above the ground.' });
  const lev = compilePcPower(LEVITATE, { level: 1, abilities: AB });

  it('compiles the sustain: a sustained hover, 3 squares up or down per sustain, a limit of 4; the horizontal square is reported', () => {
    const rise = lev.def.effect.find(e => e.kind === 'rise');
    assert.ok(rise && rise.kind === 'rise', JSON.stringify(lev.def.effect));
    assert.equal(rise.sustain, 'move');
    assert.equal(rise.sustainRise, 3);
    assert.equal(rise.limit, 4);
    assert.equal(rise.softLanding, true);
    assert.equal(lev.def.sustain, 'move');
    assert.ok(lev.notAutomated.some(n => /1 square horizontally/.test(n)), lev.notAutomated.join(' | '));
  });

  function table(auto: boolean): Runner {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('wiz', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [mba(8), lev.def], controller: 'player:w' }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ], options: { autoPlayerReactions: auto } }));
    r.start();
    return r;
  }

  it('a seat is asked how high (4 first, the default); it picks 2', () => {
    const r = table(false);
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: lev.def.id } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }>;
    assert.ok(d, 'a height window');
    assert.deepEqual(d.options.map(o => o.label.split(' (')[0]), ['Rise 4 squares', 'Rise 3 squares', 'Rise 2 squares', 'Rise 1 square']);
    r.do({ type: 'ChooseEffect', actorId: 'wiz', decisionId: d.id, option: '2' } as Command);
    assert.equal(r.at('wiz').altitude, 2);
    const hover = r.at('wiz').conditions.find(c => c.kind === 'hover')!;
    assert.equal(hover.duration.kind, 'sustain');
  });

  it('an automatic seat rises the full 4', () => {
    const r = table(true);
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: lev.def.id } as Command);
    assert.equal(r.at('wiz').altitude, 4);
  });

  it('sustained next turn it stays up and may move 3 up or down (never past 4); unsustained it floats down unhurt', () => {
    const r = table(false);
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: lev.def.id } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    r.do({ type: 'ChooseEffect', actorId: 'wiz', decisionId: d.id, option: '3' } as Command); // 1 square up
    assert.equal(r.at('wiz').altitude, 1);
    r.endTurn();
    r.untilTurn('wiz');                                     // round 2
    const hover = r.at('wiz').conditions.find(c => c.kind === 'hover')!;
    assert.ok(hover, 'still up at the start of its next turn');
    assert.equal(r.check({ type: 'Sustain', actorId: 'wiz', effectId: hover.id, altitude: 5 } as Command).legal, false, 'more than 3 up, and past the limit');
    r.do({ type: 'Sustain', actorId: 'wiz', effectId: hover.id, altitude: 4 } as Command);
    assert.equal(r.at('wiz').altitude, 4);
    r.endTurn();
    assert.equal(r.at('wiz').altitude, 4, 'sustained: it stays up through the end of this turn');
    r.untilTurn('wiz');                                     // round 3: not sustained
    r.endTurn();
    assert.equal(r.at('wiz').altitude ?? 0, 0, 'the levitation ends and it floats down');
    assert.equal(r.at('wiz').hp, r.at('wiz').maxHp, 'no falling damage');
  });
});

// ── 14 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('review 14 — the whole-attack heads keep every printed filter', () => {
  it('"An enemy adjacent to the knight makes an attack" keeps its adjacency (it fired on any attack anywhere)', () => {
    const t = parseTriggerText('An enemy adjacent to the knight makes an attack', 'Knight')!;
    assert.equal(t.when, 'attackMade');
    assert.equal(t.filter?.adjacent, true);
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('far', { pos: { x: 12, y: 5, elev: 0 }, side: 'party', initiativeBonus: 20, powers: [claw] } as never),
      monster('near', { pos: { x: 6, y: 5, elev: 0 }, side: 'party', initiativeBonus: 15, powers: [claw] } as never),
      pc('knightFoe', { pos: { x: 12, y: 6, elev: 0 }, side: 'enemy', initiativeBonus: 1 } as never),
      monster('knight', { pos: { x: 5, y: 5, elev: 0 }, side: 'enemy', initiativeBonus: 0 }),
    ] }));
    r.state.combatants.knight.passives.triggers.push(watcher('Knightly', t));
    r.start();
    r.d20(15);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'far', powerId: 'pw-claw', targetIds: ['knightFoe'] } as Command), 'Knightly'), 0, 'an attack across the room');
    r.endTurn();
    r.d20(15);
    assert.equal(fired(r.do({ type: 'Attack', actorId: 'near', powerId: 'pw-claw', targetIds: ['knight'] } as Command), 'Knightly'), 1);
  });

  it('an ally\'s attack is its own event; a two-event head keeps the per-swing reading it had', () => {
    const ally = parseTriggerText('An ally adjacent to you makes an attack')!;
    assert.equal(ally.when, 'attackMade');
    assert.equal(ally.who, 'ally');
    const slaad = parseTriggerText('An enemy adjacent to the slaad moves or makes an attack.', 'Golden Slaad')!;
    assert.equal(slaad.when, 'attacked');
    assert.equal(slaad.filter?.adjacent, true);
  });

  it('the monster rows of the same shape keep their range, adjacency and exclusion (the prod scan)', () => {
    assert.deepEqual(parseTriggerText('An enemy within 5 squares of the zealot attacks an ally of the zealot.', 'Daggerburg Zealot')?.filter, { range: 5, byEnemy: true });
    assert.deepEqual(parseTriggerText('An enemy adjacent to the fell skeleton attacks an ally of the skeleton and does not include the skeleton as a target.', 'Karkothi Fell Skeleton')?.filter,
      { adjacent: true, byEnemy: true, onlyIfNotIncludingMe: true });
    assert.deepEqual(parseTriggerText('An enemy you have marked attacks an ally.')?.filter, { onlyIfMarkedByMe: true, byEnemy: true });
    // 0.8.318 (review): an unreadable condition is not automated. The plain reading it had fired on every attack on
    // every ally across the map once round 2 answered `allyAttacked` in the reaction pass too.
    assert.equal(parseTriggerText('when an enemy attacks an ally and this stormlizard is within 5 squares of at least one other bluespawn stormlizard', 'Bluespawn Stormlizard'), null);
  });
});
