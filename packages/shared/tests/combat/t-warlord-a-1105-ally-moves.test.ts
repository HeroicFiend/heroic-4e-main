/**
 * 0.8.351 — lane T-WARLORD-A (Nov 4, veteran L1 delve run: a party of three run from one
 * seat — the warlord, a fighter, a wizard). Plan decision 1: a shift or move a power GRANTS an ally is OFFERED to the
 * ally's seat as a destination pick (its own square among the lit squares), never auto-placed; the engine places it only
 * where nobody can be asked (a brain-run ally, automatic player reactions).
 *
 * PRINTED TEXT (prod compendium, read 2026-11-05 from https://heroic4e.com/api/entries/<id>)
 *   Wolf Pack Tactics (Warlord Attack 1, f9a4761f-225d-4543-8b7e-1c781ea68ac8), Special: "Before the attack, an ally
 *     adjacent to you or to the target can shift 1 square as a free action."  (8RAas5CZpt8aQ18dTudx)
 *   Opening Shove (Warlord Attack 1, ce3de80f-d96a-4f9a-8a79-5ade1919bf78), Hit: "You push the target 1 square. Then choose
 *     one ally you can see. That ally either shifts a number of squares equal to your Intelligence modifier or makes a
 *     melee basic attack against the target."  (RiQCbVmKkadnOic3jddO)
 *   Battlefront Shift (Warlord Feature, ID_FMP_POWER_10887 / dd750e33-…), Encounter, No Action, Close burst 3, Target:
 *     "You or one ally in burst", Trigger: "You roll initiative", Effect: "The target shifts half his or her speed."
 *     (MAkn8kdaeFCqI8vBuBgd)
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-warlord-a-1105-ally-moves.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey, Decision, Effect, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const WARLORD: Record<AbilityKey, number> = { str: 16, con: 12, dex: 10, int: 16, wis: 10, cha: 12 };
const ctx = { level: 1, abilities: WARLORD, weaponDieExpr: '1d10' };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name, name: over.name, usage: over.usage ?? 'At-Will', usageRaw: null, actionType: over.actionType ?? 'Standard Action',
    attackType: over.attackType ?? null, rangeLine: over.rangeLine ?? null, keywords: over.keywords ?? ['Martial', 'Weapon'], className: 'Warlord', level: 1,
    target: over.target ?? null, attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: null, effectLine: over.effectLine ?? null,
    triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null, requirementLine: null, sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: over.computedAttackBonus ?? null, computedDamageExpression: over.computedDamageExpression ?? null, targetDefense: null, type: over.type ?? null,
  } as PcPowerInput;
}

const WOLF_PACK = () => compilePcPower(card({
  id: 'wpt', name: 'Wolf Pack Tactics', attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC',
  hitLine: '1[W] + Strength modifier damage.\r  Level 21: 2[W] + Strength modifier damage.', computedAttackBonus: 20, computedDamageExpression: '1d10+3',
  specialLine: 'Before the attack, an ally adjacent to you or to the target can shift 1 square as a free action.',
}), ctx);
const OPENING_SHOVE = () => compilePcPower(card({
  id: 'os', name: 'Opening Shove', attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. Reflex', computedAttackBonus: 20,
  hitLine: 'You push the target 1 square. Then choose one ally you can see. That ally either shifts a number of squares equal to your Intelligence modifier or makes a melee basic attack against the target.',
}), ctx);
const BATTLEFRONT_SHIFT = () => compilePcPower(card({
  id: 'bfs', name: 'Battlefront Shift', usage: 'Encounter', actionType: 'No Action', attackType: 'Close', rangeLine: 'Close burst 3', keywords: ['Martial'],
  target: 'You or one ally in burst', triggerLine: 'You roll initiative', effectLine: 'The target shifts half his or her speed.', type: 'Feature',
}), ctx);

const windowsFor = (r: ReturnType<typeof runner>, id: string) => r.state.pendingDecisions.filter(d => d.forId === id);
const at = (r: ReturnType<typeof runner>, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });
const has = (cells: Array<{ x: number; y: number }>, c: { x: number; y: number }) => cells.some(x => x.x === c.x && x.y === c.y);
const FOE = { initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } };

describe('T-WARLORD-A — Wolf Pack Tactics: the ally shift BEFORE the attack is offered (8RAas5CZpt8aQ18dTudx)', () => {
  it('compiles the Special line: a declinable shift of one ally adjacent to you or the target, before the attack (it had been dropped with no note)', () => {
    const { def } = WOLF_PACK();
    assert.deepEqual(def.before, [{ kind: 'shift', squares: 1, optional: true, who: 'oneAllyWithin1OfSelfOrTarget', timing: 'before' }]);
    assert.equal(def.effect.length, 0);
    assert.equal(def.notAutomated, undefined);
  });

  const party = (opts: { auto?: boolean; fighterController?: string } = {}) => {
    const { def } = WOLF_PACK();
    return runner(encounter({ options: { autoPlayerReactions: !!opts.auto }, combatants: [
      pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [def, mba(5)] }),
      // The fighter stands beside the TARGET (not the warlord); the wizard beside the warlord.
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, controller: opts.fighterController ?? 'host' }),
      pc('wizo', { className: 'wizard', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, ...FOE }),
    ] }));
  };

  it('one seat runs the party: the warlord picks WHICH ally (or none), the attack waits, then the ally picks its square (its own included)', () => {
    const r = party();
    r.start();
    const events = r.do({ type: 'Attack', actorId: 'bledo', powerId: 'wpt', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackDeclared').length, 0, 'the attack waits for the pick');
    assert.equal(evs(events, 'AttackPaused').length, 1);
    const pick = windowsFor(r, 'bledo').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.ok(pick, 'the warlord is asked which ally');
    assert.deepEqual([...pick.candidates].sort(), ['fighter', 'wizo']);
    assert.equal(pick.canDecline, true, '"can shift" — none is an answer');
    r.do({ type: 'ChooseTarget', actorId: 'bledo', decisionId: pick.id, targetId: 'fighter' });
    const move = windowsFor(r, 'fighter').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move, 'the fighter is asked where it shifts');
    assert.equal(move.mode, 'shift');
    assert.ok(has(move.candidates, { x: 7, y: 5 }), 'staying put is offered');
    assert.ok(has(move.candidates, { x: 7, y: 4 }));
    assert.equal(evs(r.log, 'AttackDeclared').length, 0, 'still before the attack');
    r.d20(15);
    const after = r.do({ type: 'ChooseMoveDestination', actorId: 'fighter', decisionId: move.id, cell: { x: 7, y: 4 } });
    assert.deepEqual(at(r, 'fighter'), { x: 7, y: 4 });
    const types = after.map(e => (e as { body?: { type: string } }).body?.type ?? (e as { type?: string }).type);
    const shiftedAt = types.indexOf('Shifted');
    const declaredAt = types.indexOf('AttackDeclared');
    assert.ok(shiftedAt >= 0 && declaredAt > shiftedAt, 'the shift lands, then the attack is made');
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('choosing none: nobody moves and the attack is made', () => {
    const r = party();
    r.start();
    r.do({ type: 'Attack', actorId: 'bledo', powerId: 'wpt', targetIds: ['orc'] });
    const pick = windowsFor(r, 'bledo').find(d => d.kind === 'chooseTarget')!;
    r.d20(15);
    const events = r.do({ type: 'ChooseTarget', actorId: 'bledo', decisionId: pick.id, decline: true });
    assert.equal(evs(events, 'AttackDeclared').length, 1);
    assert.deepEqual(at(r, 'fighter'), { x: 7, y: 5 });
    assert.deepEqual(at(r, 'wizo'), { x: 4, y: 5 });
  });

  it('automatic player reactions (the autopilot): no window, the engine takes the pick and the attack is made', () => {
    const r = party({ auto: true });
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'bledo', powerId: 'wpt', targetIds: ['orc'] });
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(evs(events, 'AttackResolved').length, 1);
    // 0.8.353 (T-ALLYSHIFT): the engine's square for a move before the attack closes on the target, flanking where it can;
    // the fighter it picks (beside the orc, opposite the warlord) already flanks it, so it stays (it shifted away before).
    assert.equal(evs(events, 'Shifted').length, 0, 'the fighter already flanks the orc');
    assert.deepEqual(at(r, 'fighter'), { x: 7, y: 5 });
  });
});

describe('T-WARLORD-A — Opening Shove: the chosen ally either shifts (its own squares) or swings (RiQCbVmKkadnOic3jddO)', () => {
  it('compiles one pick of an ally you can see, then ONE branch the ally takes — never both, and no note', () => {
    const { def } = OPENING_SHOVE();
    assert.equal(def.notAutomated, undefined, '"Then choose one ally you can see" is read');
    assert.equal(def.hit[0].kind, 'forcedMove');
    const pick = def.hit[1] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(pick.kind, 'choose');
    assert.equal(pick.who, 'oneAllyWithin99');
    const branch = pick.then[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(branch.decider, 'subject');
    assert.equal(branch.options!.length, 2);
    assert.deepEqual(branch.options![0].then, [{ kind: 'shift', squares: 3, who: 'ally' }]);
    assert.equal(branch.options![1].then[0].kind, 'usePower');
    assert.equal(def.hit.length, 2, 'the shift and the swing are no longer siblings');
  });

  const party = () => {
    const { def } = OPENING_SHOVE();
    return runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [def, mba(5)] }),
      pc('fighter', { pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 20, powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
      pc('wizo', { className: 'wizard', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, ...FOE }),
    ] }));
  };
  const toShiftWindow = (r: ReturnType<typeof runner>) => {
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bledo', powerId: 'os', targetIds: ['orc'] });
    const push = windowsFor(r, 'bledo').find(d => d.kind === 'forcedMoveDestination')!;
    assert.ok(push, 'the push is the warlord\'s to aim (as before)');
    r.do({ type: 'ChooseForcedMoveDestination', actorId: 'bledo', decisionId: push.id, cell: { x: 7, y: 7 } });
    const pick = windowsFor(r, 'bledo').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.ok(pick, 'then the warlord picks the ally');
    r.do({ type: 'ChooseTarget', actorId: 'bledo', decisionId: pick.id, targetId: 'fighter' });
    const branch = windowsFor(r, 'fighter').find((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect')!;
    assert.ok(branch, 'the fighter (its seat) takes the branch');
    return branch;
  };

  it('the fighter takes the shift: its seat is asked WHERE (3 squares, its own square lit), and it lands there — not in the corner', () => {
    const r = party();
    const branch = toShiftWindow(r);
    r.do({ type: 'ChooseEffect', actorId: 'fighter', decisionId: branch.id, option: '0' });
    const move = windowsFor(r, 'fighter').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move, 'the chosen ally is asked for its square (S5 had walked it to the engine\'s square)');
    assert.equal(move.squares, 3);
    assert.ok(has(move.candidates, { x: 5, y: 7 }), 'staying put is offered');
    assert.ok(has(move.candidates, { x: 6, y: 8 }), 'a square beside the pushed orc');
    r.do({ type: 'ChooseMoveDestination', actorId: 'fighter', decisionId: move.id, cell: { x: 6, y: 8 } });
    assert.deepEqual(at(r, 'fighter'), { x: 6, y: 8 });
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(evs(r.log, 'AttackResolved').filter(e => e.attackerId === 'fighter').length, 0, 'no swing as well');
  });

  it('the fighter takes the swing instead: a melee basic attack against the pushed orc, and no shift', () => {
    const r = party();
    const branch = toShiftWindow(r);
    // Bring the fighter into reach of the orc's new square first (the swing needs it).
    r.state.combatants.fighter.pos = { x: 6, y: 7, elev: 0 };
    r.d20(15);
    r.do({ type: 'ChooseEffect', actorId: 'fighter', decisionId: branch.id, option: '1' });
    assert.equal(evs(r.log, 'AttackResolved').filter(e => e.attackerId === 'fighter').length, 1);
    assert.equal(evs(r.log, 'Shifted').filter(e => e.combatantId === 'fighter').length, 0);
  });
});

describe('T-WARLORD-A — Battlefront Shift: the shift is offered when initiative is rolled (MAkn8kdaeFCqI8vBuBgd)', () => {
  const party = (auto = false) => {
    const { def } = BATTLEFRONT_SHIFT();
    return runner(encounter({ options: { autoPlayerReactions: auto }, combatants: [
      pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, speed: 6, powers: [def, mba(5)] }),
      pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, speed: 5 }),
      pc('wizo', { className: 'wizard', pos: { x: 5, y: 7, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 12, y: 5, elev: 0 }, ...FOE }),
    ] }));
  };
  it('using it asks the warlord WHO shifts (you or one ally in the burst), then that creature\'s seat WHERE — half its speed', () => {
    const r = party();
    r.start();
    const offer = windowsFor(r, 'bledo').find(d => d.kind === 'reaction')!;
    assert.ok(offer, 'offered as initiative is rolled (as before)');
    r.do({ type: 'Interrupt', actorId: 'bledo', decisionId: offer.id, powerId: 'bfs' });
    const pick = windowsFor(r, 'bledo').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.ok(pick, 'the card\'s target is picked — before 0.8.351 "the target" was nobody and nothing happened');
    assert.deepEqual([...pick.candidates].sort(), ['bledo', 'fighter', 'wizo']);
    r.do({ type: 'ChooseTarget', actorId: 'bledo', decisionId: pick.id, targetId: 'wizo' });
    const move = windowsFor(r, 'wizo').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move, 'the wizard is asked where');
    assert.equal(move.mode, 'shift');
    assert.equal(move.squares, 3, 'half of speed 6');
    assert.ok(has(move.candidates, { x: 5, y: 7 }), 'staying put is offered');
    r.do({ type: 'ChooseMoveDestination', actorId: 'wizo', decisionId: move.id, cell: { x: 3, y: 9 } });
    assert.deepEqual(at(r, 'wizo'), { x: 3, y: 9 });
  });
  it('the warlord can pick himself: his own seat aims his shift', () => {
    const r = party();
    r.start();
    const offer = windowsFor(r, 'bledo').find(d => d.kind === 'reaction')!;
    r.do({ type: 'Interrupt', actorId: 'bledo', decisionId: offer.id, powerId: 'bfs' });
    const pick = windowsFor(r, 'bledo').find(d => d.kind === 'chooseTarget')!;
    r.do({ type: 'ChooseTarget', actorId: 'bledo', decisionId: pick.id, targetId: 'bledo' });
    const move = windowsFor(r, 'bledo').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move);
    assert.equal(move.moverId, 'bledo');
    r.do({ type: 'ChooseMoveDestination', actorId: 'bledo', decisionId: move.id, cell: { x: 8, y: 5 } });
    assert.deepEqual(at(r, 'bledo'), { x: 8, y: 5 });
  });
});

describe('T-WARLORD-A — a triggered card whose target is an ally the event did not name (Cunning Adjustment, the same shape)', () => {
  // Prod (115d467c-cd89-40cd-a2c4-1bfb9810be68): Personal, Target "One ally adjacent to you", Trigger "You hit an enemy with a
  // melee attack.", Effect "The target shifts 3 squares as a free action and gains combat advantage against the triggering
  // enemy until the end of your next turn." Before 0.8.351 "the target" was the enemy the warlord hit: the ENEMY shifted.
  it('the warlord hits: he picks the adjacent ally, and the ally — not the enemy — shifts, aimed at its own seat', () => {
    const { def } = compilePcPower(card({
      id: 'ca', name: 'Cunning Adjustment', usage: 'Encounter', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Martial'],
      target: 'One ally adjacent to you', triggerLine: 'You hit an enemy with a melee attack.',
      effectLine: 'The target shifts 3 squares as a free action and gains combat advantage against the triggering enemy until the end of your next turn.',
    }), ctx);
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('bledo', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: WARLORD, powers: [def, mba(20, '1d8+3', { id: 'b-mba' })] }),
      pc('fighter', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 20 }),
      pc('wizo', { className: 'wizard', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, ...FOE }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bledo', powerId: 'b-mba', targetIds: ['orc'] });
    const offer = windowsFor(r, 'bledo').find(d => d.kind === 'reaction' || d.kind === 'attackHit');
    assert.ok(offer, 'offered on the hit');
    r.do({ type: 'Interrupt', actorId: 'bledo', decisionId: offer!.id, powerId: 'ca' });
    const pick = windowsFor(r, 'bledo').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.ok(pick);
    assert.deepEqual([...pick.candidates].sort(), ['fighter', 'wizo']);
    r.do({ type: 'ChooseTarget', actorId: 'bledo', decisionId: pick.id, targetId: 'fighter' });
    const move = windowsFor(r, 'fighter').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move, 'the fighter aims its shift');
    r.do({ type: 'ChooseMoveDestination', actorId: 'fighter', decisionId: move.id, cell: { x: 7, y: 6 } });
    assert.deepEqual(at(r, 'fighter'), { x: 7, y: 6 });
    assert.deepEqual(at(r, 'orc'), { x: 6, y: 5 }, 'the enemy stays where it was');
  });
});

describe('T-WARLORD-A — the generic shapes', () => {
  const card = (effect: Effect[], over: Partial<PowerDef> = {}) => power({ id: 'g', name: 'Grant Test', action: 'minor', kind: 'utility', area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'creature' }, effect, ...over });
  const three = (c: PowerDef, opts: { auto?: boolean; ally?: string } = {}) => runner(encounter({ options: { autoPlayerReactions: !!opts.auto }, combatants: [
    pc('lead', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [c] }),
    pc('a', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, controller: opts.ally ?? 'host' }),
    pc('b', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 10, controller: opts.ally ?? 'host' }),
    monster('orc', { pos: { x: 12, y: 12, elev: 0 }, ...FOE }),
  ] }));

  it('"Choose an ally within 5 squares of you. That ally shifts 2 squares.": the picked ally is asked for its square', () => {
    const read = parseEffectText('Choose an ally within 5 squares of you. That ally shifts 2 squares.', { who: 'effect', sourceLabel: 'Grant Test' });
    assert.equal(read.effects[0].kind, 'choose');
    const r = three(card(read.effects as Effect[]));
    r.start();
    r.do({ type: 'Attack', actorId: 'lead', powerId: 'g', targetIds: [] });
    const pick = windowsFor(r, 'lead').find(d => d.kind === 'chooseTarget')!;
    r.do({ type: 'ChooseTarget', actorId: 'lead', decisionId: pick.id, targetId: 'b' });
    const move = windowsFor(r, 'b').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move, 'b\'s seat aims b\'s shift');
    assert.ok(has(move.candidates, { x: 4, y: 6 }), 'its own square is lit');
    r.do({ type: 'ChooseMoveDestination', actorId: 'b', decisionId: move.id, cell: { x: 4, y: 6 } });
    assert.deepEqual(at(r, 'b'), { x: 4, y: 6 }, 'took none of it');
  });

  it('…a brain-run ally, and automatic player reactions, are not asked: the engine\'s square (0.8.353: never worse than staying put)', () => {
    const read = parseEffectText('Choose an ally within 5 squares of you. That ally shifts 2 squares.', { who: 'effect', sourceLabel: 'Grant Test' });
    for (const variant of [{ ally: 'brain' }, { auto: true }]) {
      const r = three(card(read.effects as Effect[]), variant);
      r.start();
      r.do({ type: 'Attack', actorId: 'lead', powerId: 'g', targetIds: [] });
      const pick = windowsFor(r, 'lead').find(d => d.kind === 'chooseTarget');
      if (pick) r.do({ type: 'ChooseTarget', actorId: 'lead', decisionId: pick.id, targetId: 'b' });
      assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'moveDestination').length, 0, JSON.stringify(variant));
      // 0.8.353 (T-ALLYSHIFT): the engine's own square is never a worse one than where the ally stands — with no enemy beside
      // it and no attack to set up, it stays (it used to walk away from the far orc).
      assert.equal(evs(r.log, 'Shifted').length, 0, `the engine left the ally where it stands (${JSON.stringify(variant)})`);
    }
  });

  it('"One ally within 5 squares of you can shift 1 square as a free action.": the pick may be none, the ally aims its own square', () => {
    const read = parseEffectText('One ally within 5 squares of you can shift 1 square as a free action.', { who: 'effect', sourceLabel: 'Grant Test' });
    const r = three(card(read.effects as Effect[]));
    r.start();
    r.do({ type: 'Attack', actorId: 'lead', powerId: 'g', targetIds: [] });
    const pick = windowsFor(r, 'lead').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget')!;
    assert.equal(pick.canDecline, true);
    r.do({ type: 'ChooseTarget', actorId: 'lead', decisionId: pick.id, targetId: 'a' });
    const move = windowsFor(r, 'a').find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination')!;
    assert.ok(move);
    r.do({ type: 'ChooseMoveDestination', actorId: 'a', decisionId: move.id, cell: { x: 7, y: 7 } });
    assert.deepEqual(at(r, 'a'), { x: 7, y: 7 });
  });

  it('"You and each ally in the burst can shift 1 square" (an each-target card): every mover is asked, one window after another', () => {
    const c = power({ id: 'g', name: 'Burst Shift', action: 'minor', kind: 'utility', area: { kind: 'closeBurst', size: 3 }, targets: { count: 'each', filter: 'allyOrSelf' },
      effect: [{ kind: 'shift', squares: 1, optional: true, who: 'target' }] });
    const r = three(c);
    r.start();
    r.do({ type: 'Attack', actorId: 'lead', powerId: 'g', targetIds: [] });
    const asked = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const w = r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination');
      if (!w) break;
      asked.add(w.moverId);
      assert.ok(has(w.candidates, at(r, w.moverId)), `${w.moverId}'s own square is lit`);
      r.do({ type: 'ChooseMoveDestination', actorId: w.forId, decisionId: w.id, cell: at(r, w.moverId) });
    }
    assert.deepEqual([...asked].sort(), ['a', 'b', 'lead']);
  });

  it('"You push the target 1 square, and one ally adjacent to you can shift 1 square.": the push is aimed, then the ally its shift', () => {
    const read = parseEffectText('You push the target 1 square, and one ally adjacent to you can shift 1 square.', { who: 'hit', sourceLabel: 'Push Test' });
    const atk = power({ id: 'p', name: 'Push Test', area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true }, hit: read.effects as Effect[] });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('lead', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [atk] }),
      pc('a', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20 }),
      pc('b', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, ...FOE }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'lead', powerId: 'p', targetIds: ['orc'] });
    for (let i = 0; i < 6 && r.state.pendingDecisions.length; i++) {
      const d = r.state.pendingDecisions[0];
      if (d.kind === 'forcedMoveDestination') r.do({ type: 'ChooseForcedMoveDestination', actorId: d.forId, decisionId: d.id, cell: d.candidates[0] });
      else if (d.kind === 'chooseTarget') r.do({ type: 'ChooseTarget', actorId: d.forId, decisionId: d.id, targetId: 'b' });
      else if (d.kind === 'moveDestination') {
        assert.equal(d.moverId, 'b');
        assert.equal(d.forId, 'b', 'the ally\'s own seat');
        r.do({ type: 'ChooseMoveDestination', actorId: d.forId, decisionId: d.id, cell: { x: 4, y: 7 } });
      } else assert.fail(`unexpected ${d.kind}`);
    }
    assert.deepEqual(at(r, 'b'), { x: 4, y: 7 });
    assert.equal(r.state.pendingDecisions.length, 0);
  });
});
