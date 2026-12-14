/**
 * 0.8.309 — the five residuals 0.8.308's barbarian lane wrote down for itself, closed in the same grammar.
 *
 *   1. THE SEAT SAYS WHERE A MID-LINE BLAST FALLS. `Effect.areaEffect` ("You then howl in a blast 3 that
 *      includes the target" — Howl of Fury and its seven siblings) was anchored by the engine on the placement
 *      catching the most enemies and the seat was told afterwards. It is a `areaAnchor` decision now, the same
 *      way a placed template, a `moveDestination` window and a forced move's square are the seat's.
 *   2. LURING STRIKE. "You shift 1 square and slide the target 1 square into the space you occupied": the slide
 *      compiled BEFORE the shift (both are moves, so 0.8.308's move-first rule did not order them) and the
 *      destination phrase was reported unread. Two moves in one clause now follow their PRINTED order, and
 *      `MoveDestination 'vacated'` is the square the actor itself left.
 *   3. A HAND MARK INSIDE AN EXPRESSION. "2[W] + 1[W] (off-hand weapon) + Strength modifier damage"
 *      (Blood-Spattered Frenzy) rolled one hand for the whole packet — and worse, read the second "+ 1[W]" as a
 *      flat +1, losing a weapon die outright. Each `[W]` term now carries its own hand.
 *   4. EARTHEN HAIL'S "The target also takes this damage." stayed outside the area and was reported.
 *   5. THE RECORDED PATH. A move that landed with no usable reachability map recorded only its two ends; a push,
 *      pull or slide recorded nothing at all and left an older move's path standing; a teleport left the squares
 *      of the walk before it on the record.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.309-engine-areas.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, dagger, encounter, evs, longsword, monster, pc, power, runner, type Effect, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { parseDamageLine } from '../../src/powerMath.js';
import type { AbilityKey, Decision } from '../../src/combat/types.js';

const BARB: Record<AbilityKey, number> = { str: 20, con: 16, dex: 16, int: 10, wis: 12, cha: 8 };

/** One prod card through the compiler the seat uses at Start. */
function compile(over: Partial<PcPowerInput> & { name: string }, level = 5): PowerDef & { notAutomated?: string[] } {
  const input: PcPowerInput = {
    id: over.id ?? over.name, name: over.name,
    usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter',
    actionType: over.actionType ?? 'Standard action',
    attackType: over.attackType ?? 'Melee', rangeLine: over.rangeLine ?? 'Melee weapon',
    keywords: over.keywords ?? ['Weapon'], className: over.className ?? 'Barbarian', level: over.level ?? 1,
    target: over.target ?? 'One creature',
    attackLine: over.attackLine ?? 'Strength vs. AC',
    hitLine: over.hitLine ?? null, missLine: over.missLine ?? null, effectLine: over.effectLine ?? null,
    triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null, requirementLine: over.requirementLine ?? null,
    computedAttackBonus: 0, computedDamageExpression: null, targetDefense: over.targetDefense ?? 'AC',
    type: over.type ?? 'Class',
  } as PcPowerInput;
  const out = compilePcPower({ ...input, ...over } as PcPowerInput, {
    level, abilities: BARB, className: over.className ?? 'Barbarian',
  } as never);
  return { ...out.def, notAutomated: out.def.notAutomated ?? [] } as PowerDef & { notAutomated?: string[] };
}

const parse = (t: string): ReturnType<typeof parseEffectText> => parseEffectText(t, {} as never);

// ── 1. the seat chooses where a mid-line blast lands ──────────────────────

/** A card whose Effect line opens a blast 3 that includes the target and burns everyone in it. */
const howl = (): PowerDef => power({
  name: 'Howl', action: 'standard', area: { kind: 'melee', reach: 1 },
  targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 30, kind: 'melee' },
  hit: [{
    kind: 'areaEffect', area: { kind: 'closeBlast', size: 2 }, includes: 'target',
    effects: [{ kind: 'damage', damage: { flat: 5, type: ['thunder'], auto: true }, who: 'eachEnemyInArea' }],
  } as Effect],
});

/** The howler, its target, and two more enemies standing in two DIFFERENT legal placements of the blast. */
function howlRunner(autoPlayerReactions: boolean): ReturnType<typeof runner> {
  return runner(encounter({
    battlefield: arena(16, 16),
    options: { autoPlayerReactions, reactionWindowMs: 0 },
    combatants: [
      pc('barb', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 80, weapon: longsword, powers: [howl()] }),
      monster('mark', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
      // North of the target: the placement that runs up and right catches it and the target — two.
      monster('north', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
      // South of it, in pairs: the placement that runs down and right catches the target and BOTH of these —
      // three, so that one is the engine's best and the northern one is the worse-but-legal square the seat
      // is proved to be obeyed on.
      monster('south', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
      monster('south2', { pos: { x: 8, y: 7, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
    ],
  }));
}

describe('0.8.309 — a mid-line blast is placed by the seat that owns it', () => {
  it('opens an areaAnchor window listing only the placements the card allows, best first', () => {
    const r = howlRunner(false);
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['mark'] });
    const opened = evs(events, 'DecisionOpened').map(e => e.decision).filter(d => d.kind === 'areaAnchor');
    assert.equal(opened.length, 1, 'one window, for the blast the line opened');
    const d = opened[0] as Extract<Decision, { kind: 'areaAnchor' }>;
    assert.equal(d.forId, 'barb', 'the power’s own owner decides');
    assert.equal(d.actorId, 'barb');
    assert.deepEqual(d.area, { kind: 'closeBlast', size: 2 });
    assert.ok(d.options.length >= 2, `more than one legal placement, else there is nothing to ask: ${d.options.length}`);
    // "that includes the target": every option covers the target, and they arrive best-first.
    assert.ok(d.options.every(o => o.enemies >= 1), 'every placement catches at least the target');
    for (let i = 1; i < d.options.length; i++) {
      assert.ok(d.options[i - 1].enemies >= d.options[i].enemies, 'best placement first');
    }
    // Nothing has been damaged yet — the area's body is parked on the window.
    assert.equal(evs(events, 'DamageApplied').filter(x => x.targetId !== 'mark').length, 0);
  });

  it('the seat’s anchor is where the blast falls — not the engine’s best', () => {
    const r = howlRunner(false);
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['mark'] });
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;
    // The engine's own pick is the one catching the most enemies; find a LEGAL option that catches fewer.
    const lesser = d.options.find(o => o.enemies < d.options[0].enemies);
    assert.ok(lesser, 'the board offers a worse-but-legal placement to prove the seat is obeyed');
    const after = r.do({ type: 'ChooseAreaAnchor', actorId: 'barb', decisionId: d.id, cell: lesser.cell });
    const hurt = new Set(evs(after, 'DamageApplied').map(x => x.targetId));
    assert.ok(hurt.size >= 1, 'the blast resolved where the seat put it');
    assert.equal(hurt.size, lesser.enemies, `exactly the enemies that placement covers: ${[...hurt].join(',')}`);
  });

  it('a square the card does not allow is refused, in the blast’s own words', () => {
    const r = howlRunner(false);
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['mark'] });
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;
    const res = r.tryDo({ type: 'ChooseAreaAnchor', actorId: 'barb', decisionId: d.id, cell: { x: 0, y: 0 } });
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' '), /blast cannot fall there/i);
  });

  it('the window’s default is the engine’s own best placement — and a delve with auto reactions is never asked', () => {
    // Default (a timeout / the host): the engine's first option.
    const r = howlRunner(false);
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['mark'] });
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;
    const after = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    const hurtByDefault = new Set(evs(after, 'DamageApplied').map(x => x.targetId));
    assert.equal(hurtByDefault.size, d.options[0].enemies, 'the default catches what the best placement catches');

    // Auto reactions on: no window at all, and the same creatures are hurt in the same command.
    const auto = howlRunner(true);
    auto.start();
    auto.d20(20);
    const autoEvents = auto.do({ type: 'UsePower', actorId: 'barb', powerId: auto.at('barb').powers[0].def.id, targetIds: ['mark'] });
    assert.equal(evs(autoEvents, 'DecisionOpened').filter(e => e.decision.kind === 'areaAnchor').length, 0,
      'a delve that answers for the player is not asked where its blast falls');
    const hurtAuto = new Set(evs(autoEvents, 'DamageApplied').filter(x => x.targetId !== 'mark').map(x => x.targetId));
    assert.ok(hurtAuto.size > 0, 'and the blast still lands');
  });

  it('the riders the card printed AFTER the blast wait on the answer and are not lost', () => {
    const r = runner(encounter({
      battlefield: arena(16, 16),
      options: { autoPlayerReactions: false, reactionWindowMs: 0 },
      combatants: [
        pc('barb', {
          pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 80, weapon: longsword,
          powers: [power({
            name: 'Howl then step', action: 'standard', area: { kind: 'melee', reach: 1 },
            targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 30, kind: 'melee' },
            hit: [
              { kind: 'areaEffect', area: { kind: 'closeBlast', size: 2 }, includes: 'target',
                effects: [{ kind: 'damage', damage: { flat: 5, type: ['thunder'], auto: true }, who: 'eachEnemyInArea' }] } as Effect,
              { kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' } as Effect,
            ],
          })],
        }),
        monster('mark', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
        monster('north', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
        monster('south', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
        monster('south2', { pos: { x: 8, y: 7, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
      ],
    }));
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['mark'] });
    const d = evs(events, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;
    assert.ok(d, 'the window opened');
    assert.equal(r.at('mark').conditions.some(c => c.kind === 'slowed'), false, 'the rider after the blast has not run yet');
    r.do({ type: 'ChooseAreaAnchor', actorId: 'barb', decisionId: d.id, cell: d.options[0].cell });
    assert.equal(r.at('mark').conditions.some(c => c.kind === 'slowed'), true, 'and it runs once the blast is placed');
  });
});

// ── 2. Luring Strike ──────────────────────────────────────────────────────

describe('0.8.309 — "you shift 1 square and slide the target into the space you occupied"', () => {
  it('two moves in one clause compile in the order the card prints them', () => {
    const r = parse('You shift 1 square and slide the target 1 square into the space you occupied.');
    assert.deepEqual(r.notAutomated, [], 'the destination phrase is read, not reported');
    assert.deepEqual(r.effects, [
      { kind: 'shift', squares: 1, who: 'self' },
      { kind: 'forcedMove', move: 'slide', squares: 1, destination: 'vacated', who: 'target' },
    ]);
  });

  it('every spelling of the square the actor left compiles the same destination', () => {
    for (const phrase of [
      'You shift 1 square and slide the target 1 square into the space you occupied.',
      'You shift 1 square and then slide the target 1 square into the space you left.',
      'You shift 1 square and pull the target to the square you vacated.',
      'You shift 1 square and slide the target 1 square into the square you just left.',
    ]) {
      const r = parse(phrase);
      const forced = r.effects.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
      assert.equal(forced?.destination, 'vacated', phrase);
      assert.deepEqual(r.notAutomated, [], phrase);
    }
  });

  it('the square the TARGET left is still its own destination, and is not confused with this one', () => {
    const r = parse('You slide the target 1 square, and you shift into the square the target vacated.');
    const shift = r.effects.find(e => e.kind === 'shift') as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift?.destination, 'vacatedByTarget');
  });

  it("Luring Strike's prod text: the shift is first and the slide is aimed at the square it emptied", () => {
    const def = compile({
      name: 'Luring Strike', className: 'Swordmage', usage: 'At-Will', attackLine: 'Intelligence vs. AC',
      hitLine: '1[W] damage. You shift 1 square and slide the target 1 square into the space you occupied.',
      effectLine: 'Before or after the attack, you can shift 1 square.',
      keywords: ['Arcane', 'Weapon'],
    }, 1);
    assert.deepEqual(def.notAutomated, []);
    const kinds = (def.hit ?? []).map(e => e.kind);
    assert.deepEqual(kinds, ['damage', 'shift', 'forcedMove'], 'damage, then the shift, then the slide');
    const slide = def.hit!.find(e => e.kind === 'forcedMove') as Extract<Effect, { kind: 'forcedMove' }>;
    assert.equal(slide.destination, 'vacated');
  });

  it('the target is slid into the square the hero actually left', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      options: { autoPlayerReactions: true },
      combatants: [
        pc('sword', {
          pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 60, weapon: longsword,
          powers: [power({
            name: 'Luring Strike', action: 'standard', area: { kind: 'melee', reach: 1 },
            targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 30, kind: 'melee' },
            hit: [
              { kind: 'shift', squares: 1, who: 'self' } as Effect,
              { kind: 'forcedMove', move: 'slide', squares: 1, destination: 'vacated', who: 'target' } as Effect,
            ],
          })],
        }),
        monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    const left = { ...r.at('sword').pos };
    r.d20(20);
    r.do({ type: 'UsePower', actorId: 'sword', powerId: r.at('sword').powers[0].def.id, targetIds: ['orc'] });
    const moved = r.at('sword').pos;
    assert.ok(moved.x !== left.x || moved.y !== left.y, 'the hero shifted');
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: left.x, y: left.y },
      'and the target stands in the square the hero was standing in');
  });

  it('a hero that has not moved names no square, and the slide says so instead of aiming anywhere', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      options: { autoPlayerReactions: true },
      combatants: [
        pc('sword', {
          pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 60, weapon: longsword,
          powers: [power({
            name: 'Bare slide', action: 'standard', area: { kind: 'melee', reach: 1 },
            targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 30, kind: 'melee' },
            hit: [{ kind: 'forcedMove', move: 'slide', squares: 1, destination: 'vacated', who: 'target' } as Effect],
          })],
        }),
        monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
      ],
    }));
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'sword', powerId: r.at('sword').powers[0].def.id, targetIds: ['orc'] });
    const notes = evs(events, 'Note').map(n => n.text).join(' | ');
    assert.match(notes, /has not left a square/i, `the note names the gap: ${notes}`);
  });
});

// ── 3. a hand mark inside an expression ───────────────────────────────────

describe('0.8.309 — each [W] term of an expression carries its own hand', () => {
  it('"2[W] + 1[W] (off-hand weapon)" is three weapon dice, not two and a flat +1', () => {
    const d = parseDamageLine('2[W] + 1[W] (off-hand weapon) + Strength modifier damage.')!;
    assert.equal(d.wCount, 3, 'the whole expression is 3[W]');
    assert.equal(d.flatBonus, 0, 'the "+ 1[W]" was being counted as a flat +1 — a whole weapon die lost');
    assert.deepEqual(d.wTerms, [{ count: 2 }, { count: 1, hand: 'offHand' }]);
  });

  it('a card that annotates BOTH terms stamps each with its own hand (Eruption of Steel)', () => {
    const d = parseDamageLine('2[W] (main weapon) + 2[W] (off-hand weapon) + Strength modifier + Dexterity modifier damage.')!;
    assert.equal(d.wCount, 4);
    assert.deepEqual(d.wTerms, [{ count: 2, hand: 'main' }, { count: 2, hand: 'offHand' }]);
  });

  it('a mark printed after the word "damage" closes the expression it follows', () => {
    // Ruffling Sting: the whole packet is the off hand's.
    assert.deepEqual(parseDamageLine('1[W] + Strength modifier damage (off-hand weapon)')!.wTerms, [{ count: 1, hand: 'offHand' }]);
    // Two-Wolf Pounce: the head is the MAIN weapon's; the "and 1[W] … (off-hand weapon)" beyond it is its own packet.
    assert.deepEqual(parseDamageLine('2[W] + Strength modifier damage (main weapon) and 1[W] + Strength modifier damage (off-hand weapon)')!.wTerms,
      [{ count: 2, hand: 'main' }]);
    // Whirling Rend: the mark belongs to a LATER sentence's rider, never to this head.
    assert.deepEqual(parseDamageLine('1[W] + Strength modifier damage, and an enemy adjacent to you other than the target takes 1[W] damage (off-hand weapon)')!.wTerms,
      [{ count: 1 }]);
  });

  it('the cahulak’s "(off-hand end)" is the same mark', () => {
    assert.deepEqual(parseDamageLine('1[W] + 1[W] (off-hand end) + Strength modifier damage')!.wTerms,
      [{ count: 1 }, { count: 1, hand: 'offHand' }]);
  });

  it('a mark sitting between the term and the modifier is read too (Deceptive Steel)', () => {
    assert.deepEqual(parseDamageLine('2[W] (off-hand) + Strength modifier damage')!.wTerms, [{ count: 2, hand: 'offHand' }]);
  });

  it('the compiled packet carries the terms, and a one-term card is untouched', () => {
    const two = compile({ name: 'Blood-Spattered Frenzy', hitLine: '2[W] + 1[W] (off-hand weapon) + Strength modifier damage.' }, 17);
    const dmg = (two.hit ?? []).find(e => e.kind === 'damage') as Extract<Effect, { kind: 'damage' }>;
    assert.equal(dmg.damage.weaponDice, 3, 'the multiplier every older reader sees is the SUM of the terms');
    assert.deepEqual(dmg.damage.weaponTerms, [{ count: 2 }, { count: 1, hand: 'offHand' }]);

    const one = compile({ name: 'Plain', hitLine: '2[W] + Strength modifier damage.' });
    const plain = (one.hit ?? []).find(e => e.kind === 'damage') as Extract<Effect, { kind: 'damage' }>;
    assert.equal(plain.damage.weaponTerms, undefined, 'nothing new is carried for the ordinary card');
    assert.equal(plain.damage.hand, undefined);

    const oneMarked = compile({ name: 'Ruffling Sting', hitLine: '1[W] + Strength modifier damage (off-hand weapon).' });
    const marked = (oneMarked.hit ?? []).find(e => e.kind === 'damage') as Extract<Effect, { kind: 'damage' }>;
    assert.equal(marked.damage.hand, 'offHand', 'one term’s hand is the packet’s own hand — the older shape');
    assert.equal(marked.damage.weaponTerms, undefined);
  });

  it('the engine rolls each term against the weapon its mark names', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      options: { autoPlayerReactions: true },
      combatants: [
        pc('barb', {
          pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 17, abilities: BARB, maxHp: 120,
          weapon: longsword, offHand: dagger,
          powers: [power({
            name: 'Frenzy', action: 'standard', area: { kind: 'melee', reach: 1 },
            targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 40, kind: 'melee', weapon: true },
            hit: [{ kind: 'damage', damage: { weaponDice: 3, weaponTerms: [{ count: 2 }, { count: 1, hand: 'offHand' }], type: [] } } as Effect],
          })],
        }),
        monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
      ],
    }));
    r.start();
    r.d20(20);
    const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['orc'] });
    const roll = evs(events, 'RollMade').find(x => x.kind === 'damage');
    assert.ok(roll, 'a damage roll was made');
    // Longsword 1d8 twice, dagger 1d4 once — two dice expressions in one roll, not "3d8".
    assert.match(roll.expr, /\b2d8\b/, `the main hand's two dice: ${roll.expr}`);
    assert.match(roll.expr, /\b1d4\b/, `and the off hand's one: ${roll.expr}`);
    assert.doesNotMatch(roll.expr, /\b3d8\b/, 'never three of the main weapon’s dice');
  });
});

// ── 4. "The target also takes this damage." ───────────────────────────────

describe('0.8.309 — a trailing "the target also takes this damage" is folded into the area before it', () => {
  it("Earthen Hail's blast sentence and its tail compile whole", () => {
    const def = compile({
      name: 'Earthen Hail', className: 'Cleric', attackLine: 'Wisdom vs. Fortitude', targetDefense: 'Fortitude',
      hitLine: '1[W] + Wisdom modifier damage, and enemies in a blast 3 that includes the target suffer damage equal to your Constitution modifier. The target also takes this damage.',
      keywords: ['Divine', 'Weapon'],
    }, 1);
    assert.deepEqual(def.notAutomated, [], 'the tail is no longer reported');
    const area = (def.hit ?? []).find(e => e.kind === 'areaEffect') as Extract<Effect, { kind: 'areaEffect' }>;
    assert.ok(area, 'the blast is still the area the riders read');
    const packet = area.effects.find(e => e.kind === 'damage') as Extract<Effect, { kind: 'damage' }>;
    assert.equal(packet.who, 'eachEnemyInArea');
    assert.equal((packet as { except?: string }).except, undefined, 'and the target is not excluded from it');
  });

  it('an exclusion the sentence before it wrote is LIFTED by the tail', () => {
    const r = parse('Each enemy in the blast, other than the target, takes 5 thunder damage. The target also takes this damage.');
    assert.deepEqual(r.notAutomated, []);
    const packet = r.effects.find(e => e.kind === 'damage') as Extract<Effect, { kind: 'damage' }>;
    assert.equal((packet as { except?: string }).except, undefined, '"other than the target" and "the target also" cancel');
  });

  it('with no area to fold into, the tail is applied to the target rather than reported', () => {
    const r = parse('Each enemy adjacent to you takes 5 thunder damage. The target also takes this damage.');
    assert.deepEqual(r.notAutomated, []);
    const aimed = r.effects.filter(e => e.kind === 'damage') as Array<Extract<Effect, { kind: 'damage' }>>;
    assert.equal(aimed.length, 2, 'the adjacent enemies, and the target');
    assert.equal(aimed[1].who, 'target');
    assert.deepEqual(aimed[1].damage.type, ['thunder'], 'the same damage the sentence before it named');
  });

  it("Earthen Vanguard and Earthen Fortress print the same sentence and read the same way", () => {
    for (const [name, hitLine] of [
      ['Earthen Vanguard', '2[W] + Wisdom modifier damage, and enemies in a blast 3 that includes the target suffer damage equal to 2 + your Constitution modifier. The target also takes this damage.'],
      ['Earthen Fortress', '3[W] + Wisdom modifier damage, and enemies in a blast 3 that includes the target suffer damage equal to 5 + your Constitution modifier. The target also takes this damage. All enemies damaged by this attack are knocked prone.'],
    ] as const) {
      const def = compile({ name, className: 'Cleric', attackLine: 'Wisdom vs. Fortitude', targetDefense: 'Fortitude', hitLine, keywords: ['Divine', 'Weapon'] }, 13);
      assert.deepEqual(def.notAutomated, [], name);
      assert.ok((def.hit ?? []).some(e => e.kind === 'areaEffect'), `${name} keeps its blast`);
    }
  });
});

// ── 5. the recorded path ──────────────────────────────────────────────────

describe('0.8.309 — every landed non-teleport move records the squares it passed through', () => {
  /** A hero, an enemy beside the MIDDLE of a three-square run, and a card that damages whoever it passed. */
  function pathRunner(): ReturnType<typeof runner> {
    return runner(encounter({
      battlefield: arena(14, 14),
      options: { autoPlayerReactions: true },
      combatants: [
        pc('barb', {
          pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 80, weapon: longsword, offHand: dagger,
          powers: [
            power({
              name: 'Long shift', action: 'standard', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
              effect: [{ kind: 'shift', squares: 4, who: 'self' } as Effect],
            }),
            power({
              name: 'Passed-by rider', action: 'standard', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
              effect: [{ kind: 'damage', damage: { flat: 4, type: [], auto: true }, who: 'eachEnemyAdjacentDuringMove' } as Effect],
            }),
          ],
        }),
        monster('watcher', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
      ],
    }));
  }

  it('a walked move records start, middles and landing square', () => {
    const r = pathRunner();
    r.start();
    r.do({ type: 'Move', actorId: 'barb', path: [{ x: 8, y: 7 }, { x: 9, y: 7 }, { x: 10, y: 7 }], mode: 'walk' });
    assert.deepEqual(r.at('barb').history.lastMovePath, [{ x: 7, y: 7 }, { x: 8, y: 7 }, { x: 9, y: 7 }, { x: 10, y: 7 }]);
  });

  it('a push, pull or slide records the squares it pushed the creature through', () => {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      options: { autoPlayerReactions: true },
      combatants: [
        pc('barb', {
          pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 80, weapon: longsword,
          powers: [power({
            name: 'Shove', action: 'standard', area: { kind: 'melee', reach: 1 },
            targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 40, kind: 'melee' },
            hit: [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'target', chooser: 'engine' } as Effect],
          })],
        }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
      ],
    }));
    r.start();
    r.d20(20);
    r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id, targetIds: ['orc'] });
    const path = r.at('orc').history.lastMovePath ?? [];
    assert.ok(path.length >= 2, `a push records its own squares, not nothing: ${JSON.stringify(path)}`);
    assert.deepEqual(path[0], { x: 3, y: 2 }, 'starting where it stood');
    assert.deepEqual(path[path.length - 1], { x: r.at('orc').pos.x, y: r.at('orc').pos.y }, 'ending where it landed');
    assert.equal(path.length, Math.max(Math.abs(path[path.length - 1].x - 3), Math.abs(path[path.length - 1].y - 2)) + 1,
      'one square per step, none of them skipped');
  });

  it('a teleport records no squares between: only where it arrived', () => {
    const r = runner(encounter({
      battlefield: arena(14, 14),
      options: { autoPlayerReactions: true },
      combatants: [
        pc('fey', {
          pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 5, abilities: BARB, maxHp: 80, weapon: longsword,
          powers: [power({
            name: 'Fey Step', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
            effect: [{ kind: 'teleport', squares: 5, who: 'self' } as Effect],
          })],
        }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'fey', path: [{ x: 3, y: 2 }, { x: 4, y: 2 }], mode: 'walk' });
    assert.equal((r.at('fey').history.lastMovePath ?? []).length, 3, 'the walk is on the record');
    r.do({ type: 'UsePower', actorId: 'fey', powerId: r.at('fey').powers[0].def.id });
    const after = r.at('fey').history.lastMovePath ?? [];
    assert.equal(after.length, 1, `a teleport crosses nothing — the walk's squares must not stand: ${JSON.stringify(after)}`);
    assert.deepEqual(after[0], { x: r.at('fey').pos.x, y: r.at('fey').pos.y });
  });

  it('an enemy beside the MIDDLE of an engine-driven shift is one the rider reaches', () => {
    const r = pathRunner();
    r.start();
    // A four-square shift the ENGINE aims (away from the watcher across the room): it LANDS the mover on a
    // square rather than walking it step by step, and the squares between must still be on the record.
    r.do({ type: 'UsePower', actorId: 'barb', powerId: r.at('barb').powers[0].def.id });
    const path = r.at('barb').history.lastMovePath ?? [];
    assert.ok(path.length > 2, `the middles are recorded, not just the two ends: ${JSON.stringify(path)}`);
    const dist = Math.max(Math.abs(path[path.length - 1].x - 7), Math.abs(path[path.length - 1].y - 7));
    assert.equal(path.length, dist + 1, `one square per step of the shift: ${JSON.stringify(path)}`);
    assert.deepEqual({ x: path[path.length - 1].x, y: path[path.length - 1].y }, { x: r.at('barb').pos.x, y: r.at('barb').pos.y });
  });
});
