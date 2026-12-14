/**
 * 0.8.317 lane A — delve powers (five tracker tickets).
 *
 *  1. KFePRCLjx6Eh9ysP0tWP (a user's warden): Thorn Strike is "Melee 2" — a creature two squares away is in reach
 *     with a reach-1 weapon. (The reporter withdrew it: the target was an object. Pinned so it stays true.)
 *  2. 1dqDncjEaom7zO4GY9n2 (same warden): Go with the Flow's "An enemy within 5 squares of you that you can see
 *     moves willingly" was "trigger not understood" — the adverb broke the head. Warden's Fury / Grasp fire on a
 *     marked enemy's attack that leaves the warden out (both reported runs had every marked enemy attack the
 *     warden himself, where neither may fire).
 *  3. VnoyrpYatlW2Nd0VFY7A (a user's trident artificer): a "Melee or Ranged weapon" card held with a
 *     thrown weapon is thrown at a target beyond its melee reach (PHB p.215/218); a target in reach keeps the
 *     melee half (0.8.295's point-blank rule).
 *  4. BvVvH5iKjzwSM6fg1qrs (a user's bard): Shout of Triumph's " Virtue of Valor" line — "The number of
 *     squares you push the target and slide the allies equals your Constitution modifier".
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-lane-a.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, monster, pc, power, runner, longsword, type TriggerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { Command, PowerDef, WeaponInfo } from '../../src/combat/index.js';

function compile(name: string, fields: Record<string, string>, level: number, className: string, abilities = { str: 16, con: 18, dex: 12, int: 10, wis: 14, cha: 18 }): PowerDef {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level,
    target: fields.Target ?? null,
    attackLine: fields.Attack ?? null, hitLine: fields.Hit ?? null, missLine: null,
    effectLine: fields.Effect ?? null,
    triggerLine: fields.Trigger ?? null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: fields.Attack ? 6 : null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  return (compilePcPower(input, { level, abilities, className } as never) as { def: PowerDef }).def;
}

// ── 1. Melee 2 ────────────────────────────────────────────────────────────────────────────────────────────

/** Prod card 9f0e6065-5361-4ce3-9feb-0fea92d0d822, verbatim. */
const THORN_STRIKE: Record<string, string> = {
  Hit: '1[W] + Strength modifier damage, and you pull the target 1 square. Level 21: 2[W] + Strength modifier damage.',
  Attack: 'Strength vs. AC', Target: 'One creature', Keywords: 'Primal, Weapon', 'Power Type': 'Attack',
  'Action Type': 'Standard action', 'Attack Type': 'Melee 2', 'Power Usage': 'At-Will',
};

describe('0.8.317 #1 — Thorn Strike (Melee 2) reaches two squares with a reach-1 weapon', () => {
  it('a creature two squares away is a legal target, three squares is not', () => {
    const thorn = compile('Thorn Strike', THORN_STRIKE, 3, 'warden');
    assert.deepEqual(thorn.area, { kind: 'melee', reach: 2, weapon: true });
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('wd', { pos: cell(2, 2), powers: [mba(6), thorn], weapon: { ...longsword, reach: 1 }, initiativeBonus: 10 }),
      monster('near', { pos: cell(4, 2) }),
      monster('far', { pos: cell(5, 2) }),
    ] }));
    r.start(); r.untilTurn('wd');
    assert.equal(r.check({ type: 'Attack', actorId: 'wd', powerId: thorn.id, targetIds: ['near'] }).legal, true);
    const far = r.check({ type: 'Attack', actorId: 'wd', powerId: thorn.id, targetIds: ['far'] });
    assert.equal(far.legal, false);
    assert.match(far.reasons.join('|'), /out of reach \(reach 2, distance 3\)/);
  });
});

// ── 2. Go with the Flow; Warden's Fury ────────────────────────────────────────────────────────────────────

/** Prod card e0e55174-19b3-42cf-86b0-b82b1b67dab0, verbatim. */
const GO_WITH_THE_FLOW: Record<string, string> = {
  Effect: 'You shift half your speed and gain combat advantage against the target until the end of your next turn.',
  Target: 'The triggering enemy', Trigger: 'An enemy within 5 squares of you that you can see moves willingly.',
  Keywords: 'Martial', 'Power Type': 'Utility', 'Action Type': 'Immediate Reaction', 'Attack Type': 'Personal',
  'Power Usage': 'Encounter',
};

describe('0.8.317 #2 — "moves willingly" is a voluntary move of the named creature', () => {
  it('the trigger reads as `moved` by an enemy within 5, with no "not understood" note', () => {
    const t = parseTriggerText(GO_WITH_THE_FLOW.Trigger);
    assert.ok(t, 'the head is read');
    assert.equal(t!.when, 'moved');
    assert.equal(t!.who, 'enemy');
    assert.equal(t!.filter?.range, 5);
    const def = compile('Go with the Flow', GO_WITH_THE_FLOW, 3, 'gladiator');
    assert.equal(def.trigger?.when, 'moved');
    assert.ok(!(def.notAutomated ?? []).some(n => /trigger not understood/.test(n)), JSON.stringify(def.notAutomated));
  });

  it("the seat is offered Go with the Flow when an enemy within 5 squares walks, not when one 8 squares off does", () => {
    const flow = compile('Go with the Flow', GO_WITH_THE_FLOW, 3, 'gladiator');
    const build = (orcAt: ReturnType<typeof cell>) => {
      const r = runner(encounter({ battlefield: arena(16, 12), options: { autoPlayerReactions: false }, combatants: [
        pc('wd', { pos: cell(2, 2), powers: [mba(6), flow], controller: 'player:p1', initiativeBonus: 10 }),
        monster('orc', { pos: orcAt, initiativeBonus: 0 }),
      ] }));
      r.start(); r.untilTurn('orc');
      return r;
    };
    const near = build(cell(5, 5));
    const ev1 = near.do({ type: 'Move', actorId: 'orc', path: [cell(6, 5)], mode: 'walk' } as Command);
    const offered = evs(ev1, 'DecisionOpened').map(x => x.decision).filter(d => d.forId === 'wd');
    assert.ok(offered.length > 0, `expected a reaction window for the warden: ${JSON.stringify(evs(ev1, 'DecisionOpened').map(x => x.decision.kind))}`);
    const far = build(cell(12, 5));
    const ev2 = far.do({ type: 'Move', actorId: 'orc', path: [cell(13, 5)], mode: 'walk' } as Command);
    assert.equal(evs(ev2, 'DecisionOpened').filter(x => x.decision.forId === 'wd').length, 0, 'out of range: nothing offered');
  });

  it("a push or a teleport another creature makes (not the mover's own movement) does not offer it (review)", () => {
    const flow = compile('Go with the Flow', GO_WITH_THE_FLOW, 3, 'gladiator');
    const mover = (effect: PowerDef['hit']) => power({ name: 'Mover', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, effect });
    const run = (effect: PowerDef['hit']) => {
      const card = mover(effect);
      const r = runner(encounter({ battlefield: arena(16, 12), options: { autoPlayerReactions: false }, combatants: [
        pc('wd', { pos: cell(2, 2), powers: [mba(6), flow], controller: 'player:p1', initiativeBonus: 1 }),
        // brain-run so the engine aims the push itself (a seat would be asked where it goes)
        pc('wiz', { pos: cell(3, 5), powers: [mba(6), card], controller: 'brain', initiativeBonus: 10 }),
        monster('orc', { pos: cell(5, 5), initiativeBonus: 0 }),
      ] }));
      r.start(); r.untilTurn('wiz');
      return r.do({ type: 'UsePower', actorId: 'wiz', powerId: card.id, targetIds: ['orc'] } as Command);
    };
    for (const [label, fx] of [
      ['push', [{ kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }]],
      ['teleport', [{ kind: 'teleport', squares: 3, who: 'target' }]],
    ] as const) {
      const events = run(fx as unknown as PowerDef['hit']);
      assert.ok(evs(events, label === 'push' ? 'ForcedMoved' : 'Teleported').length > 0, `${label}: the orc was moved`);
      assert.equal(evs(events, 'DecisionOpened').filter(x => x.decision.forId === 'wd').length, 0, `${label}: nothing offered`);
    }
  });

  it('a plain "moves" (no adverb) keeps its reading — no willing-only filter', () => {
    const t = parseTriggerText('An ally within 5 squares of you moves or shifts.');
    assert.equal(t?.when, 'moved');
    assert.equal(t?.filter?.willingOnly, undefined);
    assert.equal(parseTriggerText(GO_WITH_THE_FLOW.Trigger)?.filter?.willingOnly, true);
  });
});

describe("0.8.317 #2 — Warden's Fury answers a marked enemy's attack on someone else (and never one on the warden)", () => {
  const FURY: TriggerDef = {
    when: 'markedEnemyAttacksOther', who: 'marked', filter: { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true },
    then: { power: power({ name: "Warden's Fury", action: 'immediateInterrupt', keywords: ['primal', 'weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'fort', bonus: 8, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }] }) },
    actionCost: 'immediateInterrupt', auto: true, label: "Warden's Fury", feature: 'wardensFury',
  };
  const table = () => {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('wd', { pos: cell(3, 2), powers: [mba(6)], triggers: [FURY], controller: 'player:p1', initiativeBonus: 10 }),
      pc('ally', { pos: cell(5, 2), initiativeBonus: 5 }),
      monster('orc', { pos: cell(4, 2), maxHp: 80, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'mark', duration: 'eont', feature: 'naturesWrath', who: 'target' }, sourceId: 'wd', label: 'naturesWrath' } as Command);
    r.untilTurn('orc');
    return r;
  };
  const slam = (r: ReturnType<typeof runner>, target: string): Command => ({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: [target] } as Command);

  it('the orc marked by the warden swings at the ally: Fury swings back at Fortitude', () => {
    const r = table();
    assert.equal(r.at('orc').marks.markedBy, 'wd', 'the mark is recorded as the warden\'s');
    r.d20(15, 15);
    const events = r.do(slam(r, 'ally'));
    const swing = evs(events, 'AttackDeclared').find(a => a.attackerId === 'wd');
    assert.ok(swing, 'the warden swung');
    assert.equal(swing!.vs, 'fort');
  });

  it('the same orc swinging at the warden himself: nothing fires', () => {
    const r = table();
    r.d20(15);
    const events = r.do(slam(r, 'wd'));
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'wd').length, 0);
  });
});

// ── 3. Thrown weapons ─────────────────────────────────────────────────────────────────────────────────────

const trident: WeaponInfo = {
  name: 'Trident', dieExpr: '1d8', groups: ['spear'], reach: 1, ranged: { normal: 3, long: 6 },
  properties: ['heavy thrown', 'versatile'], heavyThrown: true, versatile: true, enhancement: 1,
} as WeaponInfo;

function dualCard(): PowerDef {
  return power({
    name: 'Magic Weapon', dualWeapon: true, keywords: ['arcane', 'weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }],
  });
}

function throwTable(weapon: WeaponInfo, farAt = cell(5, 2)) {
  const card = dualCard();
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('art', { pos: cell(2, 2), powers: [mba(6), card], weapon, initiativeBonus: 10 }),
    monster('near', { pos: cell(3, 2), maxHp: 60 }),
    monster('far', { pos: farAt, maxHp: 60 }),
  ] }));
  r.start(); r.untilTurn('art');
  return { r, card };
}

describe('0.8.317 #3 — a "Melee or Ranged weapon" card is thrown with a heavy or light thrown weapon', () => {
  it('a target beyond the melee reach but within the throw is legal, and the attack is a ranged one', () => {
    const { r, card } = throwTable(trident);
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['far'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    // The adjacent orc makes the throw provoke — it IS a ranged attack.
    assert.ok(leg.provokes.some(p => p.by === 'near' && p.why === 'rangedAdjacent'), JSON.stringify(leg.provokes));
    r.d20(10, 15);
    const events = r.do({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['far'] });
    const decl = evs(events, 'AttackDeclared').find(a => a.attackerId === 'art');
    assert.ok(decl, 'the throw was made');
    assert.deepEqual(decl!.targetIds, ['far']);
    assert.equal(decl!.kind, 'ranged', 'the executed attack is the thrown (ranged) half');
  });

  it("a card that shifts BEFORE its attack keeps the melee half when the shift brings the target into reach (review)", () => {
    // Evasive Strike's shape: "before the attack, you shift 2 squares". The far orc stands 3 squares off, the
    // adjacent one beside the seat: shift in and stab — no throw, no ranged-attack opportunity attack.
    const card = power({ ...dualCard(), name: 'Evasive Strike', before: [{ kind: 'shift', squares: 2, who: 'self' }] as never });
    const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
      pc('art', { pos: cell(2, 2), powers: [mba(6), card], weapon: trident, initiativeBonus: 10 }),
      monster('near', { pos: cell(3, 3), maxHp: 60 }),
      monster('far', { pos: cell(5, 2), maxHp: 60 }),
    ] }));
    r.start(); r.untilTurn('art');
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['far'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.ok(!leg.provokes.some(p => p.why === 'rangedAdjacent'), `no ranged provoke: ${JSON.stringify(leg.provokes)}`);
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['far'] });
    const decl = evs(events, 'AttackDeclared').find(a => a.attackerId === 'art');
    assert.ok(decl, 'the attack was made');
    assert.equal(decl!.kind, 'melee', 'shift in and stab, not a point-blank throw');
  });

  it('the adjacent target keeps the melee half — no point-blank throw, no provoking (0.8.295)', () => {
    const { r, card } = throwTable(trident);
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['near'] });
    assert.equal(leg.legal, true);
    assert.equal(leg.provokes.length, 0);
    assert.equal(r.at('art').powers[1].def.area.kind, 'melee', 'the card itself stays bound to melee');
  });

  it("the seat's target list before it picks holds both halves' targets", () => {
    const { r, card } = throwTable(trident);
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: [] });
    assert.deepEqual([...(leg.preview?.legalTargets ?? [])].sort(), ['far', 'near']);
  });

  it('beyond the long range (6) the throw is refused with the range', () => {
    const { r, card } = throwTable(trident, cell(9, 2));
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['far'] });
    assert.equal(leg.legal, false);
  });

  it('a weapon with no throw (a longsword) still refuses the far target as out of reach', () => {
    const { r, card } = throwTable(longsword);
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['far'] });
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join('|'), /out of reach/);
  });
});

// ── 4. Virtue of Valor ────────────────────────────────────────────────────────────────────────────────────

/** Prod card 5f9ebd59-c2b5-41dd-afaa-695b16ff9097, with its " Virtue of Valor" field folded onto the Effect line
 *  the way heroSetup's `withFeatureRiderLines` folds it for a Virtue of Valor bard. */
const SHOUT_OF_TRIUMPH: Record<string, string> = {
  Hit: '1d6 + Charisma modifier thunder damage, and you push the target 1 square.',
  Attack: 'Charisma vs. Fortitude',
  Effect: 'You slide each ally in the blast 1 square. The number of squares you push the target and slide the allies equals your Constitution modifier.',
  Target: 'Each enemy in blast', Keywords: 'Arcane, Implement, Thunder', 'Power Type': 'Attack',
  'Action Type': 'Standard action', 'Attack Type': 'Close blast 3', 'Power Usage': 'Encounter',
};

describe("0.8.317 #4 — Shout of Triumph's Virtue of Valor: push and slide equal the Constitution modifier", () => {
  it('both moves take the Constitution modifier, and the sentence is no longer reported unread', () => {
    const def = compile('Shout of Triumph', SHOUT_OF_TRIUMPH, 3, 'bard');
    const push = def.hit.find(e => e.kind === 'forcedMove');
    const slide = def.effect.find(e => e.kind === 'forcedMove');
    assert.ok(push && push.kind === 'forcedMove' && slide && slide.kind === 'forcedMove');
    assert.equal(push.move, 'push');
    assert.equal(slide.move, 'slide');
    for (const m of [push, slide]) {
      assert.equal((m as { ability?: string }).ability, 'con', JSON.stringify(m));
      assert.equal(m.squares, 0, 'no flat part — the modifier alone');
    }
    assert.ok(!(def.notAutomated ?? []).some(n => /number of squares/i.test(n)), JSON.stringify(def.notAutomated));
  });

  it('without the rider line the printed 1 square stands', () => {
    const def = compile('Shout of Triumph', { ...SHOUT_OF_TRIUMPH, Effect: 'You slide each ally in the blast 1 square.' }, 3, 'bard');
    const push = def.hit.find(e => e.kind === 'forcedMove');
    assert.ok(push && push.kind === 'forcedMove');
    assert.equal(push.squares, 1);
    assert.equal((push as { ability?: string }).ability, undefined);
  });

  it('the one-object spelling still reads (Thundering Howl: "push each enemy")', () => {
    const def = compile('Thundering Howl', {
      Hit: '1d8 + Strength modifier thunder damage, and you push the target 1 square.', Attack: 'Strength vs. Fortitude',
      Effect: 'The number of squares you push each enemy equals your Constitution modifier.',
      Target: 'Each enemy in blast', Keywords: 'Primal, Thunder, Weapon', 'Power Type': 'Attack',
      'Action Type': 'Standard action', 'Attack Type': 'Close blast 3', 'Power Usage': 'Encounter',
    }, 3, 'barbarian');
    const push = def.hit.find(e => e.kind === 'forcedMove');
    assert.ok(push && push.kind === 'forcedMove');
    assert.equal((push as { ability?: string }).ability, 'con');
  });
});
