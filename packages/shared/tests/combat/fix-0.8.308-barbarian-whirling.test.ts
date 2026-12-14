/**
 * 0.8.308 — a user's veteran barbarian ("Whirling Slayer", dual-wielding, L5), three reports from one
 * browser delve:
 *
 *   · Howl of Fury    (49j1tWHV0GtIrRA1a2L4) "Howl of fury allows a blast 3 after the attack which doesn't
 *                     appear to be happening" — the blast sentence applied nothing and the Constitution-modifier
 *                     thunder damage landed on the ONE creature the card excludes (the target).
 *   · Whirling Step   (vDb5q5zQ0LgmCvES5Exh) "does not allow dealing of extra damage to a target during the
 *                     shift" — the hit-conditional off-hand packet was dropped whole.
 *   · Whirling Lunge  (mcFNrMDpYmPutJedpDJd) "doesn't seem to use the nice 'choose your square' shift 2 picker?
 *                     it moves you randomly wasting the attack" — a trigger answered after its attack had
 *                     finished ran with `pausable: false`, so the engine's heuristic took the shift.
 *
 * Nothing here is a per-card special case: each row below is the GRAMMAR, and the sibling cards that print the
 * same sentence are asserted beside the reported one.
 *   · `areaEffect` — "a blast N that includes the target": 8 cards (Howl of Fury, Thundering Howl, Harbinger of
 *     Doom, Terrifying Howl, Leaves Before the Wind, Earthen Hail, Earthen Vanguard, Earthen Fortress).
 *   · `DamageSpec.hand` — "1[W] damage (off-hand weapon)": 25 cards.
 *   · "you deal X damage to <who>" — 6 cards (the Whirling line, Frenzied Scramble, Whirling Skirmish).
 *   · `…AdjacentDuringMove` — "adjacent to you at some point during the shift": Whirling Step alone prints it;
 *     the recorded path it reads (`history.lastMovePath`) is written by every landed move.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.308-barbarian-whirling.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, dagger, encounter, ev, evs, longsword, monster, pc, power, runner, type Effect, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey } from '../../src/combat/types.js';

// ── Compiling the prod text ───────────────────────────────────────────────

const BARB: Record<AbilityKey, number> = { str: 20, con: 16, dex: 16, int: 10, wis: 12, cha: 8 };

/** One prod card through the compiler the seat uses at Start. */
function compile(over: Partial<PcPowerInput> & { name: string }, level = 5): PowerDef & { notAutomated?: string[] } {
  const input: PcPowerInput = {
    id: over.id ?? over.name, name: over.name,
    usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter',
    actionType: over.actionType ?? 'Standard action',
    attackType: over.attackType ?? 'Melee', rangeLine: over.rangeLine ?? 'Melee weapon',
    keywords: over.keywords ?? ['Primal', 'Weapon'], className: 'Barbarian',
    level: 'level' in over ? over.level ?? null : 1,
    target: 'target' in over ? over.target : 'One creature',
    attackLine: 'attackLine' in over ? over.attackLine : 'Strength vs. AC',
    hitLine: over.hitLine ?? null, missLine: null, effectLine: over.effectLine ?? null,
    ...(over.triggerLine ? { triggerLine: over.triggerLine } : {}),
    ...(over.requirementLine ? { requirementLine: over.requirementLine } : {}),
    computedAttackBonus: 'attackLine' in over && over.attackLine === null ? null : 0,
    computedDamageExpression: null,
    targetDefense: 'attackLine' in over && over.attackLine === null ? null : 'AC',
    type: over.type ?? 'Attack',
  };
  return compilePcPower(input, { level, abilities: BARB, className: 'barbarian' } as never).def;
}

const HOWL_OF_FURY = '1[W] + Strength modifier damage. You then howl in a blast 3 that includes the target. '
  + 'Each enemy in the blast, other than the target, takes thunder damage equal to your Constitution modifier. '
  + 'If you are raging, the thunder damage equals 3 + your Constitution modifier. '
  + 'Level 21: 2[W] + Strength modifier damage, and add 5 to the thunder damage, whether or not you are raging.';

const asArea = (e: Effect | undefined): Extract<Effect, { kind: 'areaEffect' }> => {
  assert.ok(e && e.kind === 'areaEffect', `expected an areaEffect, got ${e?.kind ?? '(nothing)'}`);
  return e;
};

describe('0.8.308 — "a blast 3 that includes the target" is a second area, not a dropped sentence', () => {
  it('Howl of Fury compiles the blast, the exclusion and the raging amount, with nothing left over', () => {
    const def = compile({ id: 'ID_FMP_POWER_8223', name: 'Howl of Fury', usage: 'At-Will', keywords: ['Primal', 'Thunder', 'Weapon'], hitLine: HOWL_OF_FURY });
    assert.deepEqual(def.notAutomated ?? [], [], 'the whole Hit line reads');
    // The swing itself is untouched: the card's own area is still the melee attack.
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, weapon: true });
    assert.equal(def.hit[0].kind, 'damage');
    const area = asArea(def.hit[1]);
    assert.deepEqual(area.area, { kind: 'closeBlast', size: 3 });
    assert.equal(area.includes, 'target');
    // The rider inside it: the rage branch and the printed one, both aimed at the blast less the target.
    const when = area.effects[0];
    assert.ok(when.kind === 'when' && when.predicate.kind === 'self.stance' && when.predicate.form === 'rage');
    for (const branch of [when.then[0], when.else![0]]) {
      assert.ok(branch.kind === 'damage');
      assert.equal(branch.who, 'eachEnemyInArea');
      assert.equal(branch.except, 'target', 'the sentence excludes the creature the swing hit');
      assert.equal(branch.damage.ability, 'con');
      assert.deepEqual(branch.damage.type, ['thunder']);
    }
    assert.equal((when.then[0] as Extract<Effect, { kind: 'damage' }>).damage.flat, 3, 'raging: 3 + Con');
    assert.equal((when.else![0] as Extract<Effect, { kind: 'damage' }>).damage.flat, undefined, 'not raging: Con alone');
  });

  // The same sentence on the four siblings that hang a DIFFERENT rider on the blast — the area is the grammar,
  // the rider is the card's own.
  const siblings: Array<[string, string, (a: Extract<Effect, { kind: 'areaEffect' }>) => void]> = [
    ['Thundering Howl',
      '1[W] + Strength modifier damage. You then howl in a blast 3 that includes the target. Each enemy in the blast takes 1d6 thunder damage and is pushed 1 square.',
      a => {
        const d = a.effects[0];
        assert.ok(d.kind === 'damage' && d.who === 'eachEnemyInArea');
        assert.equal(d.damage.dice, '1d6');
      }],
    ['Terrifying Howl',
      '3[W] + Strength modifier thunder damage. You then howl in a blast 3 that includes the target. Each enemy in the blast is immobilized until the end of your next turn.',
      a => {
        const c = a.effects[0];
        assert.ok(c.kind === 'condition' && c.condition === 'immobilized' && c.who === 'eachEnemyInArea');
      }],
    ['Leaves Before the Wind',
      '3[W] + Strength modifier damage. You then howl in a blast 3 that includes the target. You slide each enemy in the blast 3 squares.',
      a => {
        const f = a.effects[0];
        assert.ok(f.kind === 'forcedMove' && f.move === 'slide' && f.squares === 3 && f.who === 'eachEnemyInArea');
      }],
    ['Harbinger of Doom',
      '1[W] + Strength modifier damage. You then howl in a blast 3 that includes the target. Each enemy in the blast gains vulnerable 5 to all damage until the end of your next turn.',
      a => {
        const v = a.effects[0];
        assert.ok(v.kind === 'vulnerable' && v.value === 5 && v.who === 'eachEnemyInArea');
      }],
  ];
  for (const [name, hit, check] of siblings) {
    it(`${name} compiles the same blast through the same rule`, () => {
      const def = compile({ name, hitLine: hit });
      const area = asArea(def.hit[1]);
      assert.deepEqual(area.area, { kind: 'closeBlast', size: 3 });
      assert.equal(area.includes, 'target');
      check(area);
    });
  }

  it("Earthen Hail's one-breath spelling reads the same way (the cleric's card, not the barbarian's)", () => {
    const def = compile({
      name: 'Earthen Hail', attackLine: 'Wisdom vs. Fortitude',
      hitLine: '1[W] + Wisdom modifier damage, and enemies in a blast 3 that includes the target suffer damage equal to your Constitution modifier.',
    });
    const area = asArea(def.hit[1]);
    assert.deepEqual(area.area, { kind: 'closeBlast', size: 3 });
    const d = area.effects[0];
    assert.ok(d.kind === 'damage' && d.who === 'eachEnemyInArea' && d.damage.ability === 'con');
  });
});

// ── Playing Howl of Fury ──────────────────────────────────────────────────

/** Howl of Fury as the seat plays it, compiled from the prod text. */
const howlCard = (): PowerDef => compile({ id: 'howl', name: 'Howl of Fury', usage: 'At-Will', keywords: ['Primal', 'Thunder', 'Weapon'], hitLine: HOWL_OF_FURY });

/** A rage the barbarian can be in, so "if you are raging" has something to read. */
const enterRage = (): PowerDef => power({
  name: 'Rage of the Test', action: 'minor', usage: { kind: 'encounter' }, kind: 'utility',
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'Rage of the Test', modifiers: [], form: 'rage' }],
});

function howlBoard(): ReturnType<typeof encounter> {
  return encounter({
    battlefield: arena(14, 14),
    combatants: [
      pc('barb', {
        pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 30, level: 5, className: 'barbarian',
        abilities: BARB, maxHp: 60, weapon: longsword, offHand: dagger,
        powers: [howlCard(), enterRage()],
      }),
      // The swing's target, and a second enemy standing beside it — both inside any blast 3 that covers the target.
      monster('target', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      monster('bystander', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      // Far enough that no legal blast 3 adjacent to the barbarian can reach it.
      monster('faraway', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
    ],
  });
}

describe('0.8.308 — Howl of Fury in play', () => {
  it('the blast lands on the enemy beside the target, never on the target, and never across the room', () => {
    const r = runner(howlBoard());
    r.start();
    assert.equal(r.turn(), 'barb');
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'barb', powerId: 'howl', targetIds: ['target'] });
    const damaged = evs(events, 'DamageApplied');
    const toBystander = damaged.filter(d => d.targetId === 'bystander');
    assert.equal(toBystander.length, 1, 'the enemy beside the target takes the howl');
    // Constitution 16 → +3, and the card is a Thunder power.
    assert.equal(toBystander[0].amount, 3);
    assert.deepEqual(toBystander[0].damageType, ['thunder']);
    assert.equal(damaged.filter(d => d.targetId === 'faraway').length, 0, 'a blast 3 beside you does not reach the far corner');
    // The target takes the swing and NOT the howl: one damage intake, the weapon's.
    const toTarget = damaged.filter(d => d.targetId === 'target');
    assert.equal(toTarget.length, 1, '"other than the target" — the target is not in the howl');
    assert.ok(toTarget[0].amount > 3, 'that one intake is the weapon swing, not the Con-modifier howl');
  });

  it('raging, the howl is 3 + Constitution modifier instead of Constitution modifier', () => {
    const r = runner(howlBoard());
    r.start();
    r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[1].def.id });
    assert.ok(r.at('barb').conditions.some(c => c.kind === 'stance' && c.data?.form === 'rage'), 'the barbarian is raging');
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'barb', powerId: 'howl', targetIds: ['target'] });
    const toBystander = evs(events, 'DamageApplied').filter(d => d.targetId === 'bystander');
    assert.equal(toBystander.length, 1);
    assert.equal(toBystander[0].amount, 6, '3 + Con 16 (+3)');
  });

  it('with nobody beside the target the howl applies nothing and says so, rather than hitting the target', () => {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('barb', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, weapon: longsword, powers: [howlCard()] }),
        monster('target', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    }));
    r.start();
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'barb', powerId: 'howl', targetIds: ['target'] });
    assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId === 'target').length, 1, 'still only the swing');
  });
});

// ── Whirling Step ─────────────────────────────────────────────────────────

const WHIRLING_STEP_EFFECT = 'You shift 2 squares. If the attack hit, you deal 1[W] damage (off-hand weapon) '
  + 'to one or two enemies that are adjacent to you at some point during the shift.';

const whirlingStepCard = (): PowerDef => compile({
  id: 'whirling-step', name: 'Whirling Step', level: 3,
  attackLine: 'Strength vs. AC (main weapon)', hitLine: '1[W] + Strength modifier damage.',
  effectLine: WHIRLING_STEP_EFFECT, requirementLine: 'You must be wielding two melee weapons.',
});

describe('0.8.308 — Whirling Step: the off-hand packet during the shift', () => {
  it('compiles the hit gate, the off-hand hand, and up to two picks over the shift path', () => {
    const def = whirlingStepCard();
    assert.deepEqual(def.notAutomated ?? [], []);
    assert.equal(def.effect[0].kind, 'shift', 'the shift is taken first — the packet reads where it went');
    const gate = def.effect[1];
    assert.ok(gate.kind === 'when' && gate.predicate.kind === 'attackHits' && gate.predicate.count === 'atLeastOne',
      '"If the attack hit" is a predicate, not an unread sentence');
    const first = gate.then[0];
    assert.ok(first.kind === 'choose' && first.who === 'oneEnemyAdjacentDuringMove');
    const packet = first.then[0];
    assert.ok(packet.kind === 'damage');
    assert.equal(packet.damage.weaponDice, 1);
    assert.equal(packet.damage.hand, 'offHand', 'the parenthetical names the hand the dice come from');
    const second = first.then[1];
    assert.ok(second && second.kind === 'choose' && second.who === 'oneEnemyAdjacentDuringMove',
      '"one or two" is a second pick nested in the first, one window at a time');
    assert.equal(second.except, 'hitThisList', 'the second pick skips the creature the first one hit');
  });

  it("the off-hand packet rolls the OFF-HAND weapon's die, not the main hand's", () => {
    // The barbarian walks from (2,2) to (4,2); `watcher` at (3,3) is beside the squares it PASSED THROUGH and
    // not beside the one it ended in. The reported bug and this row are the same rule: the path, not the
    // destination. Every landed move records the path, not only a shift, so a walk proves the same reader.
    const r = runner(encounter({
      battlefield: arena(12, 12),
      combatants: [
        pc('barb', {
          pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 60,
          weapon: longsword, offHand: dagger,
          powers: [power({
            name: 'Off-hand rider', action: 'standard', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
            effect: [{ kind: 'damage', damage: { weaponDice: 1, hand: 'offHand', type: [], auto: true }, who: 'eachEnemyAdjacentDuringMove' }],
          })],
        }),
        monster('watcher', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'barb', path: [{ x: 3, y: 2 }, { x: 4, y: 2 }], mode: 'walk' });
    assert.deepEqual(r.at('barb').history.lastMovePath, [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }]);
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id });
    const hit = evs(events, 'DamageApplied').filter(d => d.targetId === 'watcher');
    assert.equal(hit.length, 1, 'the enemy beside a square the shift passed through is in the set');
    // Dagger 1d4 (1–4); a longsword would be 1d8 and could not be told apart on a 1–4 roll, so assert the roll's
    // own expression rather than the total.
    const roll = evs(events, 'RollMade').find(x => x.kind === 'damage');
    assert.ok(roll, 'a damage roll was made');
    assert.match(roll.expr, /^1d4\b/, `the off-hand dagger's die, not the longsword's: ${roll.expr}`);
  });

  it('an enemy that was never beside any square of the shift is not in the set', () => {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('barb', {
          pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 60,
          weapon: longsword, offHand: dagger,
          powers: [power({
            name: 'Off-hand rider', action: 'standard', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
            effect: [{ kind: 'damage', damage: { weaponDice: 1, hand: 'offHand', type: [], auto: true }, who: 'eachEnemyAdjacentDuringMove' }],
          })],
        }),
        monster('near', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
        monster('far', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'barb', path: [{ x: 3, y: 2 }, { x: 4, y: 2 }], mode: 'walk' });
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id });
    const ids = evs(events, 'DamageApplied').map(d => d.targetId);
    assert.deepEqual(ids, ['near']);
  });

  it('end to end, as the delve plays it: the seat aims the shift, then picks the one or two enemies', () => {
    // `autoPlayerReactions: false` is what `useDelveRun` starts a delve with, so this is the reporter's seat.
    const r = runner(encounter({
      battlefield: arena(14, 14),
      options: { autoPlayerReactions: false, mode: 'delve' },
      combatants: [
        pc('barb', {
          pos: { x: 3, y: 6, elev: 0 }, controller: 'player:seat-1', initiativeBonus: 30, level: 5,
          className: 'barbarian', abilities: BARB, maxHp: 60, weapon: longsword, offHand: dagger,
          powers: [whirlingStepCard()],
        }),
        monster('target', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 60, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
        // Beside the square the shift STARTS in and no other square of the path — the creature the old engine
        // could never have found, because it only ever looked at where the shift ended.
        monster('startNeighbour', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
        // Beside the square the shift ENDS in.
        monster('endNeighbour', { pos: { x: 2, y: 9, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
        monster('faraway', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(20);
    const swing = r.do({ type: 'Attack', actorId: 'barb', powerId: 'whirling-step', targetIds: ['target'] });
    const moveWindow = evs(swing, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'moveDestination');
    assert.ok(moveWindow, 'the seat aims the shift');
    const stepped = r.do({ type: 'ChooseMoveDestination', actorId: 'barb', decisionId: moveWindow.id, cell: { x: 3, y: 8 } });
    assert.deepEqual({ x: r.at('barb').pos.x, y: r.at('barb').pos.y }, { x: 3, y: 8 });
    const firstPick = evs(stepped, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'chooseTarget');
    assert.ok(firstPick, 'the seat is asked who takes the off-hand damage');
    const offered = (firstPick as { candidates: string[] }).candidates;
    assert.ok(offered.includes('startNeighbour'), 'a creature beside the square the shift LEFT is eligible');
    assert.ok(!offered.includes('faraway'), 'a creature beside no square of the path is not');
    const one = r.do({ type: 'ChooseTarget', actorId: 'barb', decisionId: firstPick.id, targetId: 'startNeighbour' });
    assert.deepEqual(evs(one, 'DamageApplied').map(d => d.targetId), ['startNeighbour']);
    const secondPick = evs(one, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'chooseTarget');
    assert.ok(secondPick, '"one or TWO enemies" — a second window, one at a time');
    assert.ok(!(secondPick as { candidates: string[] }).candidates.includes('startNeighbour'), 'the second pick skips the first');
    const two = r.do({ type: 'ChooseTarget', actorId: 'barb', decisionId: secondPick.id, targetId: 'endNeighbour' });
    assert.deepEqual(evs(two, 'DamageApplied').map(d => d.targetId), ['endNeighbour']);
  });

  it('the delve seat is asked which enemy takes the off-hand damage instead of the engine picking', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      options: { autoPlayerReactions: false, mode: 'delve' },
      combatants: [
        pc('barb', {
          pos: { x: 3, y: 3, elev: 0 }, controller: 'player:seat-1', initiativeBonus: 30, level: 5, abilities: BARB,
          maxHp: 60, weapon: longsword, offHand: dagger,
          powers: [power({
            name: 'Off-hand rider', action: 'standard', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
            effect: [{ kind: 'choose', who: 'oneEnemyAdjacentDuringMove', except: 'hitThisList', then: [{ kind: 'damage', damage: { weaponDice: 1, hand: 'offHand', type: [], auto: true }, who: 'target' }] }],
          })],
        }),
        monster('left', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
        monster('right', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id });
    const opened = ev(events, 'DecisionOpened');
    assert.equal(opened.decision.kind, 'chooseTarget');
    assert.equal(opened.decision.forId, 'barb');
    assert.deepEqual([...(opened.decision as { candidates: string[] }).candidates].sort(), ['left', 'right']);
    assert.equal(evs(events, 'DamageApplied').length, 0, 'nothing lands until the seat has said where');
    const after = r.do({ type: 'ChooseTarget', actorId: 'barb', decisionId: opened.decision.id, targetId: 'right' });
    assert.deepEqual(evs(after, 'DamageApplied').map(d => d.targetId), ['right'], 'the seat chose, not the engine');
  });
});

// ── Whirling Lunge ────────────────────────────────────────────────────────

const whirlingLungeCard = (): PowerDef => compile({
  id: 'whirling-lunge', name: 'Whirling Lunge', actionType: 'Free Action', rangeLine: 'Melee 1',
  attackLine: null, target: null, level: null, type: 'Feature',
  triggerLine: 'Your attack reduces an enemy to 0 hit points',
  effectLine: 'You shift 2 squares and then deal 1[W] damage (off-hand weapon) to an enemy adjacent to you that you can see.',
});

describe('0.8.308 — Whirling Lunge: the shift is the seat\'s to aim', () => {
  it('compiles the shift before the off-hand packet, on a selfKills trigger', () => {
    const def = whirlingLungeCard();
    assert.deepEqual(def.notAutomated ?? [], []);
    assert.equal(def.trigger?.when, 'selfKills');
    assert.equal(def.trigger?.actionCost, 'free');
    const list = def.trigger!.then.effects!;
    assert.equal(list[0].kind, 'shift', 'the shift is taken before the damage — the enemy is adjacent AFTER it');
    assert.equal((list[0] as Extract<Effect, { kind: 'shift' }>).squares, 2);
    const packet = list[1];
    assert.ok(packet.kind === 'damage' && packet.who === 'oneAdjacentEnemy');
    assert.equal(packet.damage.hand, 'offHand');
  });

  // Frenzied Scramble and Whirling Skirmish print the same verb frame with "each enemy" — the same reader.
  it('Frenzied Scramble\'s "…then deal 2[W] damage (off-hand weapon) to each enemy adjacent to you" reads too', () => {
    const def = compile({
      name: 'Frenzied Scramble', level: 27,
      hitLine: '4[W] + Strength modifier damage. You shift 3 squares and then deal 2[W] damage (off-hand weapon) to each enemy adjacent to you.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    assert.equal(def.hit[1].kind, 'shift');
    const packet = def.hit[2];
    assert.ok(packet.kind === 'damage' && packet.who === 'eachAdjacentEnemy');
    assert.equal(packet.damage.weaponDice, 2);
    assert.equal(packet.damage.hand, 'offHand');
  });

  it('a kill offers the free action, and answering it opens the square picker rather than moving the hero', () => {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      options: { autoPlayerReactions: false, mode: 'delve' },
      combatants: [
        pc('barb', {
          pos: { x: 4, y: 6, elev: 0 }, controller: 'player:seat-1', initiativeBonus: 30, level: 5,
          className: 'barbarian', abilities: BARB, maxHp: 60, weapon: longsword, offHand: dagger,
          powers: [
            power({
              name: 'Finisher', action: 'standard', keywords: ['weapon'],
              area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
              attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true },
              hit: [{ kind: 'damage', damage: { dice: '100', type: [] } }],
            }),
            whirlingLungeCard(),
          ],
        }),
        monster('victim', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 5, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
        monster('next', { pos: { x: 6, y: 7, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(20);
    const kill = r.do({ type: 'Attack', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['victim'] });
    assert.ok(r.at('victim').status.dead, 'the swing dropped it');
    const window = evs(kill, 'ReactionWindow').find(w => w.forId === 'barb');
    assert.ok(window, 'the free action is offered to the seat');
    const before = { ...r.at('barb').pos };
    const took = r.do({ type: 'React', actorId: 'barb', decisionId: window.decisionId, powerId: 'whirling-lunge' });
    // THE REPORT: before this, the trigger ran with `pausable: false` and the engine's away-from-enemies
    // heuristic moved the hero before anybody could aim the shift.
    const opened = evs(took, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'moveDestination');
    assert.ok(opened, 'the seat is asked where to shift');
    assert.equal((opened as { moverId: string }).moverId, 'barb');
    assert.equal((opened as { squares: number }).squares, 2);
    assert.deepEqual(r.at('barb').pos, before, 'the hero has not moved yet');
    // The seat picks its square; the off-hand packet then reads the board from there.
    const landed = r.do({ type: 'ChooseMoveDestination', actorId: 'barb', decisionId: opened.id, cell: { x: 5, y: 7 } });
    assert.deepEqual({ x: r.at('barb').pos.x, y: r.at('barb').pos.y }, { x: 5, y: 7 });
    assert.deepEqual(evs(landed, 'DamageApplied').map(d => d.targetId), ['next'], 'the off-hand swing lands from the chosen square');
  });
});

// ── Build riders that revise a printed distance ───────────────────────────
//
// The compendium prints a build's change to a card under the FEATURE'S OWN NAME, as an indented field. The seat
// folds such a field into the Effect line when the character has the feature (`withFeatureRiderLines` in
// heroSetup — 0.8.290 for the sorcerer's Spell Source, 0.8.295 for Hunter Fighting Style); the rows below inline
// what that fold produces, as `lx-sorcerer-riders.test.ts` does, so the shared battery needs no client import.
// 28 prod cards print one of these sentences; 23 now revise a compiled move.

/** What heroSetup hands the compiler when the character HAS the keyed feature. */
const folded = (effectLine: string | null, rider: string): string =>
  [effectLine?.trim() || null, rider.trim()].filter((x): x is string => !!x).join(' ');

describe('0.8.308 — a build rider revises the printed distance', () => {
  it('Whirling Slayer makes Whirling Step shift Dexterity-modifier squares, not the printed 2', () => {
    // " Whirling Slayer": "The number of squares you shift equals your Dexterity modifier."
    const def = compile({
      id: 'whirling-step', name: 'Whirling Step', level: 3,
      attackLine: 'Strength vs. AC (main weapon)', hitLine: '1[W] + Strength modifier damage.',
      effectLine: folded(WHIRLING_STEP_EFFECT, 'The number of squares you shift equals your Dexterity modifier.'),
      requirementLine: 'You must be wielding two melee weapons.',
    });
    assert.deepEqual(def.notAutomated ?? [], [], 'the rider is applied, not reported');
    const shift = def.effect[0] as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.kind, 'shift');
    assert.equal(shift.squares, 0, 'no printed count survives — the whole distance is the modifier');
    assert.equal(shift.ability, 'dex');
    // The card still SHOWS the sentence: only the compiled distance changed.
    assert.match(def.text?.effect ?? '', /equals your Dexterity modifier/);
  });

  it("the reporter's barbarian is offered a 3-square shift, not the printed 2 (Dexterity 16)", () => {
    // The seat's own window is where the distance shows: the engine's heuristic picks the BEST square among the
    // legal ones, not the farthest, so what the shift is worth is the window's `squares` and its candidate list.
    const r = runner(encounter({
      battlefield: arena(14, 14),
      options: { autoPlayerReactions: false, mode: 'delve' },
      combatants: [
        pc('barb', {
          pos: { x: 6, y: 6, elev: 0 }, controller: 'player:seat-1', initiativeBonus: 30, level: 5,
          className: 'barbarian', abilities: BARB, maxHp: 60, weapon: longsword, offHand: dagger,
          powers: [compile({
            id: 'whirling-step', name: 'Whirling Step', level: 3,
            attackLine: 'Strength vs. AC (main weapon)', hitLine: '1[W] + Strength modifier damage.',
            effectLine: folded(WHIRLING_STEP_EFFECT, 'The number of squares you shift equals your Dexterity modifier.'),
          })],
        }),
        monster('target', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 60, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
      ],
    }));
    r.start();
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'barb', powerId: 'whirling-step', targetIds: ['target'] });
    const window = evs(events, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'moveDestination');
    assert.ok(window, 'the seat aims the shift');
    assert.equal((window as { squares: number }).squares, 3, 'Dexterity 16 → 3, not the printed 2');
    const cands = (window as { candidates: Array<{ x: number; y: number }> }).candidates;
    assert.ok(cands.some(c => Math.max(Math.abs(c.x - 6), Math.abs(c.y - 6)) === 3), 'a square 3 away is on offer');
    // And the seat can actually take it.
    r.do({ type: 'ChooseMoveDestination', actorId: 'barb', decisionId: window.id, cell: { x: 3, y: 6 } });
    assert.deepEqual({ x: r.at('barb').pos.x, y: r.at('barb').pos.y }, { x: 3, y: 6 });
  });

  it('without the build the printed 2 stands (the field is not folded in)', () => {
    const def = compile({
      id: 'whirling-step', name: 'Whirling Step', level: 3,
      attackLine: 'Strength vs. AC (main weapon)', hitLine: '1[W] + Strength modifier damage.',
      effectLine: WHIRLING_STEP_EFFECT,
    });
    const shift = def.effect[0] as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.squares, 2);
    assert.equal(shift.ability, undefined);
  });

  it('a PUSH rider reaches its host on ANOTHER line, and inside the blast (Thundering Howl × Thunderborn Wrath)', () => {
    // The rider folds onto the Effect line; the push it revises is on the Hit line, nested inside the
    // `areaEffect` the blast sentence opens. No clause reader could have reached it from its own line.
    const def = compile({
      name: 'Thundering Howl',
      hitLine: '1[W] + Strength modifier damage. You then howl in a blast 3 that includes the target. Each enemy in the blast takes 1d6 thunder damage and is pushed 1 square.',
      effectLine: 'The number of squares you push each enemy equals your Constitution modifier.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    const area = asArea(def.hit[1]);
    const push = area.effects.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.ok(push, 'the blast still carries its push');
    assert.equal(push.move, 'push');
    assert.equal(push.squares, 0);
    assert.equal(push.ability, 'con');
  });

  it('a SLIDE rider with a printed head keeps it (Leaves Before the Wind: 2 + Constitution)', () => {
    const def = compile({
      name: 'Leaves Before the Wind', level: 23,
      hitLine: '3[W] + Strength modifier damage. You then howl in a blast 3 that includes the target. You slide each enemy in the blast 3 squares.',
      effectLine: 'The number of squares you slide each enemy equals 2 + your Constitution modifier.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    const slide = asArea(def.hit[1]).effects[0] as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(slide.move, 'slide');
    assert.equal(slide.squares, 2, 'the printed head of "2 + your Constitution modifier"');
    assert.equal(slide.ability, 'con');
  });

  it('a rider whose verb has no host anywhere on the card is reported, and the printed distance stands', () => {
    const def = compile({
      name: 'Orphan rider',
      hitLine: '1[W] + Strength modifier damage.',
      effectLine: 'The number of squares you push the target equals your Strength modifier.',
    });
    assert.ok((def.notAutomated ?? []).some(n => /number of squares you push/i.test(n)), 'fail loud');
  });
});

// ── The move a second verb used to swallow ────────────────────────────────
//
// Surfaced by the build-rider work: "You shift 3 squares and then mark each enemy adjacent to you" compiled the
// mark and LOST the shift — no effect, no note. The mark reader sits ~300 lines above the move reader in the
// grammar and its `cover()` walked back to the previous COMMA (there is none), blanking the shift's own words,
// so the move reader skipped them as already spoken for and the residue check saw nothing left. Two rules:
// `moverBefore` bounds the mark's subject at the joiner, and a clause whose FIRST verb is the move applies the
// move first (the readers run in this file's order, not the sentence's).
//
// Swept over the whole prod corpus: 65 cards print "you <move> N squares and then <verb> …"; 13 powers compile
// differently now — 5 recovered a move that was being dropped in silence, 8 had their order corrected.

const parsed = (line: string, over: Record<string, unknown> = {}): Effect[] =>
  parseEffectText(line, { who: 'effect', actorName: 'you', abilities: BARB, ...over } as never).effects;

describe('0.8.308 — a move joined to a second verb is kept, and happens first', () => {
  it("Blood of Nature's Foes keeps its shift, and marks from where the shift ENDS", () => {
    const out = parsed('You shift 3 squares and then mark each enemy adjacent to you until the end of your next turn.',
      { markFeature: 'wardensFury' });
    assert.equal(out.length, 2, 'the shift is no longer swallowed');
    const shift = out[0] as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.kind, 'shift');
    assert.equal(shift.squares, 3);
    const mark = out[1] as Extract<Effect, { kind: 'mark' }>;
    assert.equal(mark.kind, 'mark');
    assert.equal(mark.who, 'eachAdjacentEnemy', 'whoever is adjacent AFTER the shift');
  });

  it('Mark of Talons, the same sentence on the Hit line', () => {
    const out = parsed('You shift 2 squares and then mark each enemy adjacent to you until the end of your next turn.',
      { who: 'hit', markFeature: 'wardensFury' });
    assert.deepEqual(out.map(e => e.kind), ['shift', 'mark']);
    assert.equal((out[0] as Extract<Effect, { kind: 'shift' }>).squares, 2);
  });

  it("Warning Premonition's leading connective does not hide the move", () => {
    // "In addition, you shift half your speed and mark one creature adjacent to you AT THE END OF THE SHIFT" —
    // the card itself says which square the mark is taken from.
    const out = parsed('In addition, you shift half your speed and mark one creature adjacent to you at the end of the shift until the end of your next turn.');
    assert.deepEqual(out.map(e => e.kind), ['shift', 'mark']);
    assert.equal((out[0] as Extract<Effect, { kind: 'shift' }>).squares, 'halfSpeed');
  });

  // A non-mark sibling: the rule is about the JOINER, not about marking.
  it('a non-mark sibling reads the same way (Go with the Flow: shift, then the advantage)', () => {
    const out = parsed('You shift half your speed and gain combat advantage against the target until the end of your next turn.');
    assert.deepEqual(out.map(e => e.kind), ['shift', 'grantCA']);
  });

  it("a slide a mark used to swallow is kept too (Form of Earth's Beneficience)", () => {
    const out = parsed('you slide the target 5 squares and mark it until the end of your next turn.', { who: 'hit' });
    assert.deepEqual(out.map(e => e.kind), ['forcedMove', 'mark']);
    assert.equal((out[0] as Extract<Effect, { kind: 'forcedMove' }>).squares, 5);
  });

  it('a move printed AFTER another verb keeps the printed order', () => {
    // Nothing is hoisted here: the card marks first and moves second, and it says so.
    const out = parsed('You mark each enemy adjacent to you until the end of your next turn, and then you shift 2 squares.',
      { markFeature: 'wardensFury' });
    assert.deepEqual(out.map(e => e.kind), ['mark', 'shift']);
  });
});

// ── A conjoined forced move inherits the clause's subject ─────────────────
//
// "Each enemy in the blast takes 1d6 thunder damage AND IS PUSHED 1 square" (Thundering Howl) pushed the SWING'S
// TARGET — the one creature the blast's riders are aimed at everyone but. The forced-move reader names its mover
// from the words between the verb and the distance, and a passive "is pushed" names nobody, so `whoFrom('')`
// returned null and the fallback was 'target'. A forced move joined by a bare "and", with no mover of its own,
// now inherits the subject the clause has already established.
//
// Swept by compiling all 5050 prod powers before and after: exactly TWO change — Thundering Howl and
// Demoralizing Shot — because the rule only bites where the clause's subject is not the target already.

describe('0.8.308 — a forced move after a bare "and" keeps the clause\'s subject', () => {
  it('Thundering Howl pushes each enemy in the blast, not the creature it hit', () => {
    const def = compile({
      name: 'Thundering Howl',
      hitLine: '1[W] + Strength modifier damage. You then howl in a blast 3 that includes the target. Each enemy in the blast takes 1d6 thunder damage and is pushed 1 square.',
    });
    assert.deepEqual(def.notAutomated ?? [], []);
    const area = asArea(def.hit[1]);
    const push = area.effects.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(push.move, 'push');
    assert.equal(push.squares, 1);
    assert.equal(push.who, 'eachEnemyInArea', 'the subject the sentence established, not the swing\'s target');
  });

  it('the same rule on a non-barbarian sibling (Demoralizing Shot, a rogue daily)', () => {
    const def = compile({
      name: 'Demoralizing Shot', attackLine: 'Dexterity vs. Will',
      hitLine: '4[W] + Dexterity modifier damage.',
      effectLine: 'Each enemy within 3 squares of the target grants combat advantage until the end of your next turn and is pushed 1 square away from the target.',
    });
    const ca = def.effect[0];
    const push = def.effect[1] as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal((ca as { who?: string }).who, 'eachEnemyWithin3OfTarget');
    assert.equal(push.kind, 'forcedMove');
    assert.equal(push.who, 'eachEnemyWithin3OfTarget', 'the push follows the same set the sentence named');
  });

  it('a forced move that NAMES its own mover is untouched', () => {
    const out = parsed('The target takes 5 damage and you push each enemy adjacent to you 2 squares.', { who: 'hit' });
    const push = out.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(push.who, 'eachAdjacentEnemy', 'the named mover wins over the inherited subject');
  });

  it('a self-aimed predecessor is never inherited', () => {
    // "you shift 2 squares and push the target 1 square" must move the TARGET, not the actor.
    const out = parsed('You shift 2 squares and push the target 1 square.');
    const push = out.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(push.who, 'target');
  });

  it('the ordinary single-target sentence still pushes the target', () => {
    const out = parsed('The target takes 5 damage and is pushed 2 squares.', { who: 'hit' });
    const push = out.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(push.who, 'target');
    assert.equal(push.squares, 2);
  });
});
