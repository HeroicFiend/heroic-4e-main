/**
 * 0.8.323 — the Sep 27 reports and the 0.8.322 owed items (see ENGINE-SEMANTICS.md "0.8.323").
 *
 *  1. ql0wzQuqhevkvbTuZEGh: "Brutal on the weapons does not reroll damage of 1" — a hero card whose seat
 *     took the sheet's resolved number ("2d6+4" on a 1[W] card) compiled to literal dice, which `damageAmount` rolled as
 *     rider dice: the wielded mordenkrad's brutal 1 never reached them. `DamageSpec.weaponHead` marks the head as the
 *     weapon's dice; the head rolls as a weapon part under the weapon's brutal rule and adds no second enhancement.
 *  2. ZjDbolqCcAxDVpDMU6Yn + vel3osZaf3Uc4eOK4whQ, the owed half of Victim of the Feywild: the square an ally
 *     is teleported to is the USER's to pick (RC p.214) — the seat that owns the card gets the `moveDestination` window
 *     for the chosen ally, the answer moves that ally, and the nested second pick still leaves the first ally out.
 *  3. Zf0zKx6RorrHZ004sWd6: the hired companion following its seat walked onto a spotted trap that lay
 *     on the first shortest route. `explorePath` plans around the known traps when another way exists and falls back
 *     to the plain search when a plate is the only way through.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.323-tracker-wave.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, ev, evs, monster, pc, power, rect, runner, type EncounterState, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { explorePath, exploreGraph, followerExploreCommand, knownTrapCells } from '../../src/proving/hostLoop.js';
import type { AbilityKey, Decision, Effect, EncounterObject, WeaponInfo } from '../../src/combat/types.js';

const BATTLEMIND: Record<AbilityKey, number> = { str: 12, con: 18, dex: 10, int: 10, wis: 13, cha: 14 };

function cardInput(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name,
    usage: over.usage ?? 'at-will', usageRaw: over.usageRaw ?? null, actionType: over.actionType ?? 'Standard',
    attackType: over.attackType ?? null, rangeLine: over.rangeLine ?? null, keywords: over.keywords ?? [],
    className: over.className ?? null, level: over.level ?? null, target: over.target ?? null,
    attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null,
    effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null,
    requirementLine: over.requirementLine ?? null, sustainLine: over.sustainLine ?? null,
    secondaryAttackLine: over.secondaryAttackLine ?? null, secondaryTargetLine: over.secondaryTargetLine ?? null,
    secondaryHitLine: over.secondaryHitLine ?? null, secondaryMissLine: over.secondaryMissLine ?? null, secondaryEffectLine: over.secondaryEffectLine ?? null,
    computedAttackBonus: over.computedAttackBonus ?? null, computedDamageExpression: over.computedDamageExpression ?? null,
    targetDefense: over.targetDefense ?? null, type: over.type ?? null,
  } as PcPowerInput;
}

// ── 1. Brutal on a sheet-resolved card ───────────────────────────────────

describe('0.8.323 #1 — a sheet-resolved [W] expression rolls under the weapon\'s brutal rule (ql0wzQuqhevkvbTuZEGh)', () => {
  const mordenkrad: WeaponInfo = { name: 'Mordenkrad', dieExpr: '2d6', groups: ['hammer'], properties: ['brutal'], brutal: 1, twoHanded: true };

  it('the compiler marks the head of the sheet\'s number as the weapon dice when the card printed [W]', () => {
    const bull = compilePcPower(cardInput({
      name: "Bull's Strength", keywords: ['augmentable', 'psionic', 'weapon'], className: 'Battlemind', level: 1,
      attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Constitution vs. AC',
      hitLine: '1[W] + Constitution modifier damage.', computedAttackBonus: 7, computedDamageExpression: '2d6+4', targetDefense: 'AC', type: 'Attack',
    }), { level: 1, abilities: BATTLEMIND });
    const dmg = bull.def.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage');
    assert.ok(dmg, 'a damage effect');
    assert.equal(dmg.damage.dice, '2d6+4', 'the sheet\'s expression is untouched');
    assert.equal(dmg.damage.weaponHead, true);
    assert.equal(dmg.damage.weaponDice, undefined, 'no [W] multiplier — the sheet already substituted it');
  });

  it('a card that printed no [W] keeps its literal dice unmarked', () => {
    const bolt = compilePcPower(cardInput({
      name: 'Mind Thrust', keywords: ['implement', 'psionic', 'psychic'], className: 'Psion', level: 1,
      attackType: 'Ranged', rangeLine: 'Ranged 10', target: 'One creature', attackLine: 'Intelligence vs. Will',
      hitLine: '1d10 + Intelligence modifier psychic damage.', computedAttackBonus: 6, computedDamageExpression: '1d10+4', targetDefense: 'Will', type: 'Attack',
    }), { level: 1, abilities: BATTLEMIND });
    const dmg = bolt.def.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage');
    assert.ok(dmg);
    assert.equal(dmg.damage.weaponHead, undefined);
  });

  function swing(spec: Extract<Effect, { kind: 'damage' }>['damage']): PowerDef {
    return power({
      id: 'pw-literal', name: "Bull's Strength", keywords: ['weapon'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: spec }],
    });
  }
  function duel(p: PowerDef) {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [p], weapon: mordenkrad }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }

  it('the head rerolls a 1 under brutal 1; the flat is added once and the expression reads as the sheet wrote it', () => {
    const r = duel(swing({ dice: '2d6+4', weaponHead: true, type: [] }));
    // The first d6 comes up 1 and is rerolled into a 3; the second is a 5.
    r.d20(15); r.die(6, 1, 3, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-literal', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').amount, 3 + 5 + 4);
    const roll = evs(events, 'RollMade').find(x => x.kind === 'damage')!;
    assert.equal(roll.expr, '2d6+4');
    assert.deepEqual(roll.dice, [3, 5]);
  });

  it('the same expression without the mark (a monster\'s dice) keeps its 1 — the flag is the whole difference', () => {
    const r = duel(swing({ dice: '2d6+4', type: [] }));
    r.d20(15); r.die(6, 1, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-literal', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').amount, 1 + 5 + 4);
  });

  it('a rider die after the head stays rider dice: brutal reaches the head alone', () => {
    const r = duel(swing({ dice: '2d6+1d8+4', weaponHead: true, type: [] }));
    // Weapon dice 1 → rerolled 4, then 6; the rider d8 is a 1 and is kept.
    r.d20(15); r.die(6, 1, 4, 6); r.die(8, 1);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-literal', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').amount, 4 + 6 + 1 + 4);
    const roll = evs(events, 'RollMade').find(x => x.kind === 'damage')!;
    assert.equal(roll.expr, '2d6+1d8+4');
  });
});

// ── 2. Victim of the Feywild — the user picks the ally's square ──────────────

describe('0.8.323 #2 — the seat that owns Victim of the Feywild picks where each ally lands (the 0.8.322 owed half)', () => {
  const TEXT = 'you can teleport one or two allies within 5 squares of the target each to different squares adjacent to the target';
  const read = parseEffectText(TEXT, { who: 'hit', sourceLabel: 'Victim of the Feywild' });
  const beside = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1;
  const pos = (r: ReturnType<typeof runner>, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });
  const windowsFor = (r: ReturnType<typeof runner>, id: string) => r.state.pendingDecisions.filter(d => d.forId === id);

  function fight(controllers: { allies: 'host' | 'brain' }) {
    const vf = power({
      id: 'vf', name: 'Victim of the Feywild', usage: { kind: 'encounter' }, keywords: ['arcane', 'force', 'implement', 'teleportation'],
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'will', bonus: 20, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '5', type: ['force'] } }, ...(read.effects as Effect[])],
    });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('bard', { className: 'bard', controller: 'player:p1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [vf] }),
      pc('a', { controller: controllers.allies, pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20 }),
      pc('b', { controller: controllers.allies, pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 15 }),
      pc('c', { controller: controllers.allies, pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'vf', targetIds: ['orc'] });
    return r;
  }

  for (const allies of ['brain', 'host'] as const) {
    it(`the ally pick, then the bard's own square window for that ally, then the second pick without it (allies ${allies}-run)`, () => {
      const r = fight({ allies });
      // The pick of the first ally is the bard's (0.8.322).
      const pick1 = windowsFor(r, 'bard').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget');
      assert.ok(pick1, 'a creature pick for the bard');
      assert.deepEqual([...pick1.candidates].sort(), ['a', 'b'], 'the two allies within 5 of the orc');
      r.do({ type: 'ChooseTarget', actorId: 'bard', decisionId: pick1.id, targetId: 'a' });
      // NEW: the square is the bard's to pick — a window for the bard's seat about a's move. 0.8.348 (D-LEADERS): a
      // player's ally (here the host-run allies) is asked for its own landing square at its own seat; a brain-run ally
      // keeps the bard's window (d-leaders-1103-ally-seat.test.ts).
      const asker = allies === 'host' ? 'a' : 'bard';
      const move1 = windowsFor(r, asker).find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination');
      assert.ok(move1, `a destination window for ${asker}`);
      assert.equal(move1.moverId, 'a');
      assert.equal(move1.mode, 'teleport');
      assert.ok(move1.candidates.length > 1);
      assert.ok(move1.candidates.every(c => beside(c, { x: 7, y: 2 })), `every offered square is beside the orc: ${JSON.stringify(move1.candidates)}`);
      assert.deepEqual(pos(r, 'a'), { x: 4, y: 4 }, 'a has not moved yet');
      if (allies === 'brain') assert.equal(windowsFor(r, 'a').length, 0, 'a brain-run ally is not asked');
      else assert.equal(windowsFor(r, 'bard').filter(d => d.kind === 'moveDestination').length, 0, 'the bard is not asked for a player\'s ally');
      const far = move1.candidates.find(c => c.x === 8 && c.y === 3)!;
      assert.ok(far, 'the far corner is on offer');
      r.do({ type: 'ChooseMoveDestination', actorId: asker, decisionId: move1.id, cell: far });
      assert.deepEqual(pos(r, 'a'), { x: 8, y: 3 }, 'a lands on the square the bard chose');
      // The nested second pick leaves a out.
      const pick2 = windowsFor(r, 'bard').find((d): d is Extract<Decision, { kind: 'chooseTarget' }> => d.kind === 'chooseTarget');
      assert.ok(pick2, 'the second pick opens after the square is answered');
      assert.deepEqual(pick2.candidates, ['b'], 'a is no longer on offer');
      r.do({ type: 'ChooseTarget', actorId: 'bard', decisionId: pick2.id, targetId: 'b' });
      const asker2 = allies === 'host' ? 'b' : 'bard';
      const move2 = windowsFor(r, asker2).find((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination');
      assert.ok(move2, 'a destination window for b');
      assert.equal(move2.moverId, 'b');
      assert.ok(!move2.candidates.some(c => c.x === 8 && c.y === 3), 'a\'s square is taken');
      // The engine's default still lands b beside the orc.
      r.do({ type: 'ResolveDecision', actorId: asker2, decisionId: move2.id, choice: 'default' });
      assert.ok(beside(pos(r, 'b'), { x: 7, y: 2 }), `b beside the orc: ${JSON.stringify(pos(r, 'b'))}`);
      assert.notDeepEqual(pos(r, 'b'), { x: 8, y: 3 });
      assert.deepEqual(pos(r, 'c'), { x: 2, y: 8 }, 'six squares away is not within 5');
      assert.equal(r.state.pendingDecisions.length, 0, 'nothing left open');
    });
  }

  it('with automatic player reactions (the 0.8.322 path) nobody is asked and both allies still arrive', () => {
    const vf = power({
      id: 'vf', name: 'Victim of the Feywild', usage: { kind: 'encounter' }, keywords: ['arcane', 'force', 'implement', 'teleportation'],
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'will', bonus: 20, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '5', type: ['force'] } }, ...(read.effects as Effect[])],
    });
    const r = runner(encounter({ combatants: [
      pc('bard', { className: 'bard', controller: 'player:p1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [vf] }),
      pc('a', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20 }),
      pc('b', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 15 }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'vf', targetIds: ['orc'] });
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.ok(beside(pos(r, 'a'), { x: 7, y: 2 }));
    assert.ok(beside(pos(r, 'b'), { x: 7, y: 2 }));
    assert.notDeepEqual(pos(r, 'a'), pos(r, 'b'));
  });
});

// ── 3. A follower walks around the traps the party has seen ──────────────────

describe('0.8.323 #3 — the hired companion following its seat plans around known traps (Zf0zKx6RorrHZ004sWd6)', () => {
  const plate = (hidden: boolean, at = { x: 6, y: 5 }): EncounterObject => ({
    id: 'obj-plate', kind: 'trap', label: 'Spear Gauntlet', cells: [at], hidden, perceptionDc: 12,
    trap: {
      power: power({
        id: 'pw-spears', name: 'Spears', area: { kind: 'closeBurst', size: 0 }, targets: { count: 'each', filter: 'creature' },
        attack: { vs: 'ac', bonus: 6, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '2d6', type: [] } }],
      }),
      trigger: 'plate', disarmDc: 12, disarmSkill: 'Thievery', armed: true, oneShot: true,
    },
  });
  const party = () => [
    pc('lead', { controller: 'player:p1', pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('comp', { controller: 'brain', pos: { x: 6, y: 9, elev: 0 }, initiativeBonus: 5, speed: 6 }),
  ];
  const crosses = (path: { x: number; y: number }[], c: { x: number; y: number }) => path.some(p => p.x === c.x && p.y === c.y);
  const state = (build: Parameters<typeof encounter>[0]): EncounterState => encounter({ options: { exploration: true }, ...build });

  it('a spotted plate on the straight line is walked around when the room is open', () => {
    const s = state({ combatants: party(), objects: [plate(false)] });
    assert.deepEqual([...knownTrapCells(s)], ['6,5']);
    const f = followerExploreCommand(s, 'lead', 'comp');
    assert.ok(f && f.command.type === 'Explore', 'the companion follows');
    const path = f.command.type === 'Explore' ? f.command.path : [];
    assert.ok(path.length > 0);
    assert.ok(!crosses(path, { x: 6, y: 5 }), `the path keeps off the plate: ${JSON.stringify(path)}`);
    const end = path[path.length - 1];
    assert.ok(Math.max(Math.abs(end.x - 6), Math.abs(end.y - 2)) <= 2 || path.length === 6, 'it still closes on the leader');
  });

  it('a plate nobody has spotted is on nobody\'s map', () => {
    const s = state({ combatants: party(), objects: [plate(true)] });
    assert.equal(knownTrapCells(s).size, 0);
  });

  it('a plate that is the only way through is crossed rather than stranding the follower', () => {
    // A one-wide corridor down x = 6; everything beside it is rock.
    const bf = arena(12, 12, { blocked: [...rect(1, 1, 5, 10), ...rect(7, 1, 10, 10)] });
    const s = state({ battlefield: bf, combatants: party(), objects: [plate(false)] });
    const g = exploreGraph(s);
    const path = explorePath(s, g, { x: 6, y: 9 }, new Set(['6,4', '6,3']), { avoid: knownTrapCells(s) });
    assert.ok(path, 'a path exists');
    assert.ok(crosses(path!, { x: 6, y: 5 }), 'the plate is the corridor, so the fallback pass walks it');
  });

  it('with a way around, the first pass never touches the plate even when it is the shortest route', () => {
    // A two-wide corridor (x = 6 and x = 7); the plate sits on x = 6 in the middle of it.
    const bf = arena(12, 12, { blocked: [...rect(1, 1, 5, 10), ...rect(8, 1, 10, 10)] });
    const s = state({ battlefield: bf, combatants: party(), objects: [plate(false)] });
    const g = exploreGraph(s);
    const path = explorePath(s, g, { x: 6, y: 9 }, new Set(['6,4']), { avoid: knownTrapCells(s) });
    assert.ok(path);
    assert.ok(!crosses(path!, { x: 6, y: 5 }), JSON.stringify(path));
  });
});
