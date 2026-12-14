/**
 * 0.8.342 (lane readings-1016) — six readings from real play.
 *
 * Cards and rules, as the compendium prints them:
 *   Regeneration (RC p.260, PHB p.293): "Regeneration is a special form of healing that restores a fixed number of hit
 *     points every round … If a creature has regeneration and at least 1 hit point, it regains a specified number of hit
 *     points at the start of its turn. However, if its current hit point total is 0 or lower, it does not regain hit
 *     points through regeneration." "Not Cumulative: … only the largest amount of regeneration applies."
 *   Enduring Soul (vampire): "While you are bloodied, you gain regeneration equal to your Charisma modifier. If you take
 *     radiant damage, your regeneration does not function until the end of your next turn."
 *   Delay (RC p.241): "You can delay your turn … When you delay, you can act at any point after another creature's turn
 *     ends … Your initiative is now at its new position … If you don't take your delayed turn before your initiative
 *     comes back up in the order, you lose the delayed turn."
 *   Hamanu's Terrible Roar (Sorcerer-King's Boon), Property: "Whenever you hit a target with a power that pushes the
 *     target, you can push the target 1 extra square. Whenever you hit a target with a thunder power, the target is
 *     deafened (save ends)." Power (Daily • Thunder): "Effect: Make an attack: Close blast 3 (creatures in blast): level
 *     + 2 vs. Fortitude; Hit: 1d6 thunder damage, and the target is pushed 1 square and deafened (save ends)."
 *   Unbalancing Attack (Rogue Attack 13), Hit: "3[W] + Dexterity modifier damage, and the target cannot shift until the
 *     end of your next turn. If the target provokes an opportunity attack from you before the start of your next turn,
 *     you gain a bonus to the attack roll and damage roll with the opportunity attack equal to your Strength modifier,
 *     and you knock the target prone on a hit."
 *   Cruel Cut Style (feat): "Furious Smash (warlord): If your ally hits with the attack this exploit provides, the target
 *     takes ongoing damage equal to your Wisdom modifier (save ends). Predator's Strike (ranger): If your beast companion
 *     hits with this exploit against a creature granting combat advantage to it, instead of adding your Wisdom modifier to
 *     the damage roll, you can have the target take ongoing damage equal to your Wisdom modifier (save ends). Riposte
 *     Strike (rogue): If you hit with the riposte this exploit grants, the target takes ongoing damage equal to your Wisdom
 *     modifier (save ends)."
 *   Mark of the Vigilante: "You gain a +2 power bonus to all defenses against opportunity attacks that you provoke by
 *     moving."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.342-readings.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import type { Battlefield } from '../../src/combat/index.js';
import type { Decision, Effect, PowerDef } from '../../src/combat/types.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { describeEvents } from '../../src/combat/describe.js';
import { view } from '../../src/combat/view.js';
import { arena, cell, dagger, encounter, evs, key, mba, monster, monsterAttack, pathTo, pc, power, rect, runner, type EncounterEvent, type Runner } from './harness.js';

// ── 1. Regeneration between rooms ────────────────────────────────────────────────────────────────────────────────────

/** Two rooms joined by an open door at (6,5): hall (1,1)…(5,10), lair (7,1)…(10,10). */
function delveMap(): Battlefield {
  const wall: string[] = [];
  for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(key(6, y));
  return arena(12, 12, {
    blocked: wall,
    doors: [{ id: 'door-lair', cells: [{ x: 6, y: 5 }], state: 'open', lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] }],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

const slay = power({
  id: 'pw-slay', name: 'Slay', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 60, type: [] } }],
});

/** A vampire (40 hit points, bloodied at 20) beside a guard in the hall; an unalerted orc in the lair. */
function regenDelve(over: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({
    battlefield: delveMap(),
    combatants: [
      pc('sorin', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 40, roomId: 'hall', powers: [slay], ...over }),
      monster('guard', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 30, roomId: 'hall', alerted: true }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 80, roomId: 'lair', alerted: false }),
    ],
    options: { exploration: true },
  }));
  r.start();
  return r;
}

const setHp = (r: Runner, id: string, hp: number) => r.do({ type: 'SetHp', actorId: 'host', targetId: id, hp });
const clearHall = (r: Runner) => { r.d20(15); return r.do({ type: 'Attack', actorId: 'sorin', powerId: 'pw-slay', targetIds: ['guard'] }); };

describe('0.8.342 #1 regeneration keeps healing between rooms', () => {
  it('Enduring Soul (regeneration 4 while bloodied): at 10 of 40 the room clear heals 4 a turn until no longer bloodied — 22, not full', () => {
    const r = regenDelve({ regeneration: { amount: 4, whileBloodiedOnly: true } });
    setHp(r, 'sorin', 10);
    const events = clearHall(r);
    assert.equal(r.state.phase, 'exploration', 'the fight is over and the party explores');
    assert.equal(r.at('sorin').hp, 22, '10 → 14 → 18 → 22: the third tick carries it past 20 and the regeneration stops');
    const regen = evs(events, 'Regenerated').filter(e => e.combatantId === 'sorin');
    assert.equal(regen.length, 1);
    assert.equal(regen[0].amount, 12);
    assert.ok(evs(events, 'Note').some(n => /regenerates 12 hit points out of combat \(3 turns of regeneration, no longer bloodied\)/.test(n.text)));
  });

  it('a regeneration with no condition (Sash of Regeneration\'s "while bloodied" aside — a permanent one) heals to full', () => {
    const r = regenDelve({ regeneration: { amount: 5 } });
    setHp(r, 'sorin', 7);
    clearHall(r);
    assert.equal(r.at('sorin').hp, 40);
  });

  it('a hero above its bloodied value with a "while bloodied" regeneration heals nothing', () => {
    const r = regenDelve({ regeneration: { amount: 4, whileBloodiedOnly: true } });
    setHp(r, 'sorin', 25);
    const events = clearHall(r);
    assert.equal(r.at('sorin').hp, 25);
    assert.equal(evs(events, 'Regenerated').length, 0);
  });

  it('a regeneration "until the end of the encounter" (Potion of Regeneration) ends with the fight and heals nothing after it', () => {
    const r = regenDelve();
    setHp(r, 'sorin', 10);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'sorin', sourceId: 'sorin', effect: { kind: 'regeneration', amount: 5, whileBloodied: true, duration: 'encounter' } } as never);
    assert.ok(r.at('sorin').conditions.some(c => c.kind === 'regeneration'));
    clearHall(r);
    assert.equal(r.at('sorin').conditions.some(c => c.kind === 'regeneration'), false, 'ended with the encounter');
    assert.equal(r.at('sorin').hp, 10);
  });

  it('a regeneration whose clock outlasts the fight ("until your next extended rest") keeps healing while bloodied', () => {
    const r = regenDelve();
    setHp(r, 'sorin', 10);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'sorin', sourceId: 'sorin', effect: { kind: 'regeneration', amount: 3, whileBloodied: true, duration: { kind: 'untilExtendedRest' } } } as never);
    clearHall(r);
    assert.equal(r.at('sorin').hp, 22, '10 + 3 × 4 = 22, past 20 on the fourth tick');
  });

  it('a dying hero (0 hit points or fewer) does not regenerate — RC p.260', () => {
    const r = regenDelve({ regeneration: { amount: 4, whileBloodiedOnly: true } });
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'sorin', hp: 0 });
    // The fight ends with the guard down by the host's hand; the hero is still at 0.
    const events = r.do({ type: 'SetHp', actorId: 'host', targetId: 'guard', hp: -10 });
    assert.equal(r.state.phase, 'exploration');
    assert.ok(r.at('sorin').hp <= 0);
    assert.equal(evs(events, 'Regenerated').filter(e => e.combatantId === 'sorin').length, 0);
  });

  it('damage taken while exploring is regenerated on the next step (the rounds keep passing)', () => {
    const r = regenDelve({ regeneration: { amount: 4, whileBloodiedOnly: true } });
    clearHall(r);
    assert.equal(r.at('sorin').hp, 40);
    setHp(r, 'sorin', 15);
    const walk = r.do({ type: 'Explore', actorId: 'sorin', path: pathTo(cell(2, 5), cell(2, 7)) });
    assert.equal(r.at('sorin').hp, 23, '15 → 19 → 23');
    assert.equal(evs(walk, 'Regenerated').length, 1);
  });

  it('a regeneration suppressed by damage until the next turn (Enduring Soul\'s radiant) has had that turn pass between rooms', () => {
    const r = regenDelve({ regeneration: { amount: 4, whileBloodiedOnly: true } });
    setHp(r, 'sorin', 10);
    r.at('sorin').history.regenerationSuppressed = true;
    clearHall(r);
    assert.equal(r.at('sorin').hp, 22);
    assert.equal(r.at('sorin').history.regenerationSuppressed, undefined);
  });
});

// ── 2. Delay to a chosen initiative position ─────────────────────────────────────────────────────────────────────────

/** Initiative (take 10): hero 20, orc 15, goblin 11, kobold 5. */
const fourInOrder = () => runner(encounter({ combatants: [
  pc('hero', { initiativeBonus: 10 }),
  monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
  monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
  monster('kobold', { pos: { x: 10, y: 2, elev: 0 }, initiativeBonus: -5 }),
] }));

describe('0.8.342 #2 Delay names the turn to come back after', () => {
  it('Delay after the goblin: the orc acts, the goblin acts, then the hero\'s delayed turn starts by itself — before the kobold', () => {
    const r = fourInOrder();
    r.start();
    assert.equal(r.turn(), 'hero');
    const d = r.do({ type: 'Delay', actorId: 'hero', afterId: 'goblin' });
    assert.equal(evs(d, 'Delayed')[0].afterId, 'goblin');
    assert.equal(r.at('hero').actions.delayAfterId, 'goblin');
    assert.equal(r.turn(), 'orc');
    r.endTurn();                                   // orc
    assert.equal(r.turn(), 'goblin');
    const events = r.endTurn();                    // goblin → the hero steps in
    assert.equal(r.turn(), 'hero');
    assert.equal(r.state.round, 1, 'the same round');
    assert.equal(r.at('hero').actions.delaying, false);
    assert.equal(r.at('hero').actions.delayAfterId, undefined);
    assert.equal(r.at('hero').actions.standard, 1, 'a whole turn');
    assert.deepEqual(r.state.order, ['orc', 'goblin', 'hero', 'kobold'], 'the hero\'s initiative is now after the goblin');
    assert.ok(evs(events, 'Note').some(n => /takes its delayed turn after goblin, as it chose/.test(n.text)));
    // AND — the order goes on from the new position, and next round the hero acts there again
    r.endTurn();                                   // hero
    assert.equal(r.turn(), 'kobold');
    r.endTurn();                                   // kobold → round 2
    assert.equal(r.state.round, 2);
    assert.equal(r.turn(), 'orc');
  });

  it('"Act now" still works before the chosen turn comes', () => {
    const r = fourInOrder();
    r.start();
    r.do({ type: 'Delay', actorId: 'hero', afterId: 'kobold' });
    r.endTurn();                                   // orc
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('hero').actions.delayAfterId, undefined, 'the choice ends with the delay');
    r.endTurn();
    assert.equal(r.turn(), 'goblin');
    r.endTurn();
    assert.equal(r.turn(), 'kobold', 'the kobold\'s turn no longer calls the hero back');
    r.endTurn();
    assert.equal(r.state.round, 2);
  });

  it('a creature that acts BEFORE the delayer in the order is next round\'s position: the hero comes back after the orc in round 2 (its own slot has not come round yet)', () => {
    // Initiative: orc 25 acts first, then the hero; the hero delays to after the orc.
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 15 }),
      monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'orc');
    r.endTurn();
    assert.equal(r.turn(), 'hero');
    r.do({ type: 'Delay', actorId: 'hero', afterId: 'orc' });
    assert.equal(r.turn(), 'goblin');
    r.endTurn();                                   // goblin → round 2 → orc
    assert.equal(r.state.round, 2);
    assert.equal(r.turn(), 'orc');
    r.endTurn();                                   // orc → the hero's chosen turn
    assert.equal(r.turn(), 'hero');
    assert.ok(!evs(r.log, 'Note').some(n => /did not take the delayed turn before their initiative came up again and lost it/.test(n.text)), 'not a lapse');
  });

  it('a delayer waiting on a creature that falls before its turn comes back when its slot passes', () => {
    const r = fourInOrder();
    r.start();
    r.do({ type: 'Delay', actorId: 'hero', afterId: 'goblin' });
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'goblin', hp: -20 });
    assert.equal(r.at('goblin').status.dead, true);
    r.endTurn();                                   // orc → the goblin's slot passes → the hero
    assert.equal(r.turn(), 'hero');
  });

  it('refuses the delayer itself, a creature not in the order, and a dead one', () => {
    const r = fourInOrder();
    r.start();
    assert.match(r.check({ type: 'Delay', actorId: 'hero', afterId: 'hero' }).reasons.join(), /another creature/);
    assert.match(r.check({ type: 'Delay', actorId: 'hero', afterId: 'nobody' }).reasons.join(), /another creature/);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'kobold', hp: -20 });
    assert.match(r.check({ type: 'Delay', actorId: 'hero', afterId: 'kobold' }).reasons.join(), /no turn in this order/);
    assert.equal(r.check({ type: 'Delay', actorId: 'hero', afterId: 'goblin' }).legal, true);
  });

  it('a creature that is itself delaying has not ended a turn: its delayers wait for the turn it takes', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.do({ type: 'Delay', actorId: 'hero', afterId: 'ally' });
    assert.equal(r.turn(), 'ally');
    r.do({ type: 'Delay', actorId: 'ally' });      // the ally puts its own turn off
    assert.equal(r.turn(), 'orc', 'the hero did not come back on the ally\'s delay');
    r.endTurn();                                   // orc
    r.do({ type: 'ResumeDelayed', actorId: 'ally' });
    assert.equal(r.turn(), 'ally');
    r.endTurn();                                   // the ally's real turn ends → the hero
    assert.equal(r.turn(), 'hero');
  });
});

// ── 3. Hamanu's Terrible Roar ────────────────────────────────────────────────────────────────────────────────────────

/** The compendium's heroic-tier row as production serves it (the Property's two sentences on two lines). */
const HAMANU_FIELDS = {
  Gold: '1800', Level: '6', 'Magic Item Type': "Sorcerer-King's Boon",
  Power: 'Power (Daily • Thunder): Standard Action. Effect: Make an attack: Close blast 3 (creatures in blast): level + 2 vs. Fortitude; Hit: 1d6 thunder damage, and the target is pushed 1 square and deafened (save ends).',
  Property: 'Whenever you hit a target with a power that pushes the target, you can push the target 1 extra square.\nWhenever you hit a target with a thunder power, the target is deafened (save ends).',
};
const DRUID_AB = { str: 11, con: 14, dex: 22, int: 9, wis: 22, cha: 12 } as const;
const hamanu = () => compileItem({ id: 'hamanu', name: "Hamanu's Terrible Roar (heroic tier)", fields: HAMANU_FIELDS, level: 6 } as never, { level: 15, abilities: { ...DRUID_AB }, className: 'druid' } as never);
const magicStones = (): PowerDef => power({
  id: 'stones', name: 'Magic Stones', keywords: ['implement', 'primal'], area: { kind: 'ranged', range: 10 },
  attack: { vs: 'ref', bonus: 15, kind: 'ranged', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d4+6', type: [] } }, { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
});
const thunderStrike = (): PowerDef => power({
  id: 'thunder', name: 'Thunder Strike', keywords: ['implement', 'primal', 'thunder'], area: { kind: 'ranged', range: 10 },
  attack: { vs: 'fort', bonus: 15, kind: 'ranged', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d8+6', type: ['thunder'] } }],
});
function hamanuBoard(): Runner {
  const item = hamanu();
  const r = runner(encounter({
    battlefield: arena(16, 12),
    combatants: [
      pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, level: 15, className: 'druid', abilities: { ...DRUID_AB },
        powers: [magicStones(), thunderStrike(), ...item.powers.map(p => p.def)], triggers: item.property!.triggers, modifiers: item.property!.modifiers }),
      monster('wolf', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ],
  }));
  r.start();
  return r;
}
const deafened = (r: Runner, id: string) => r.at(id).conditions.filter(c => c.kind === 'deafened');

describe('0.8.342 #3 Hamanu\'s Terrible Roar — a thunder power\'s hit deafens; the boon\'s own thunder daily is usable', () => {
  it('every line of the boon compiles automated: the push, the deafen, and the daily attack at the boon\'s level + 2 (8)', () => {
    const item = hamanu();
    assert.deepEqual(item.lines.map(l => l.verdict), ['automated', 'automated', 'automated'], JSON.stringify(item.lines));
    const t = item.property!.triggers.find(x => x.when === 'hit' && x.filter?.keyword?.includes('thunder'));
    assert.ok(t, 'the thunder-power trigger');
    assert.deepEqual(t!.then.effects, [{ kind: 'condition', condition: 'deafened', duration: 'saveEnds', who: 'target' }]);
    const daily = item.powers[0];
    assert.deepEqual(daily.notAutomated, []);
    assert.deepEqual([daily.def.attack?.bonus, daily.def.attack?.vs, daily.def.area, daily.def.usage.kind, daily.def.keywords], [8, 'fort', { kind: 'closeBlast', size: 3 }, 'itemDaily', ['thunder']]);
  });

  it('a thunder power\'s hit deafens the target (save ends)', () => {
    const r = hamanuBoard();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: 'thunder', targetIds: ['wolf'] });
    assert.equal(deafened(r, 'wolf').length, 1);
    assert.equal(deafened(r, 'wolf')[0].duration.kind, 'saveEnds');
    assert.ok(evs(events, 'TriggerFired').some(t => /Hamanu/.test(t.label ?? '')));
  });

  it('Magic Stones (not a thunder power) pushes 1 + 1 and deafens nothing', () => {
    const r = hamanuBoard();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: 'stones', targetIds: ['wolf'] });
    assert.equal(evs(events, 'ForcedMoved').filter(m => m.targetId === 'wolf').reduce((n, m) => n + m.squares, 0), 2);
    assert.equal(deafened(r, 'wolf').length, 0);
  });

  it('the boon\'s own daily (a thunder power): a push of 1 + 1, deafened by its own line and by the Property — two effects, each with its own save', () => {
    const r = hamanuBoard();
    const daily = hamanu().powers[0].def;
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: daily.id, targetIds: ['wolf'], origin: { x: 3, y: 4 } });
    const hit = evs(events, 'AttackResolved').find(a => a.targetId === 'wolf');
    assert.ok(hit && (hit.outcome === 'hit' || hit.outcome === 'crit'), JSON.stringify(evs(events, 'AttackResolved')));
    assert.equal(hit!.total, 15 + 8, 'd20 + the boon\'s level 6 + 2');
    assert.equal(evs(events, 'ForcedMoved').filter(m => m.targetId === 'wolf').reduce((n, m) => n + m.squares, 0), 2);
    assert.deepEqual(deafened(r, 'wolf').map(c => c.duration.kind), ['saveEnds', 'saveEnds']);
    assert.equal(r.at('druid').usage.itemDailiesUsed, 1);
  });
});

// ── 4. Unbalancing Attack's opportunity attack ───────────────────────────────────────────────────────────────────────

const ROGUE_AB = { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 10 } as const;
function pcCard(over: Partial<PcPowerInput> & { name: string }, level = 13): PowerDef {
  return compilePcPower({
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility', level: 1, ...over,
  } as PcPowerInput, { level, abilities: ROGUE_AB } as never).def;
}
const UNBALANCING_HIT = '3[W] + Dexterity modifier damage, and the target cannot shift until the end of your next turn. If the target provokes an opportunity attack from you before the start of your next turn, you gain a bonus to the attack roll and damage roll with the opportunity attack equal to your Strength modifier, and you knock the target prone on a hit.';
const unbalancing = (): PowerDef => pcCard({
  name: 'Unbalancing Attack', className: 'Rogue', type: 'Attack', keywords: ['Martial', 'Weapon'], attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature',
  attackLine: 'Dexterity vs. AC', computedAttackBonus: 18, computedDamageExpression: '3d4+8', requirementLine: 'You must be wielding a light blade.', hitLine: UNBALANCING_HIT,
} as never);

/** The rogue (Str 16: +3) beside an orc and a goblin; the rogue acts first. */
function unbalancingBoard(): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 12),
    combatants: [
      pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 13, className: 'rogue', abilities: { ...ROGUE_AB }, weapon: dagger, powers: [unbalancing(), mba(14, '1d4+4', { id: 'rogue-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 300, defenses: { ac: 25, fort: 20, ref: 20, will: 20 } }),
      monster('goblin', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 300, defenses: { ac: 25, fort: 20, ref: 20, will: 20 } }),
    ],
  }));
  r.start();
  return r;
}
const oaOf = (events: EncounterEvent[], targetId: string) => evs(events, 'AttackResolved').filter(a => a.attackerId === 'rogue' && a.targetId === targetId);

describe('0.8.342 #4 Unbalancing Attack — the opportunity attack it sets up', () => {
  it('compiles: +Str to the attack and damage rolls of the user\'s opportunity attacks against the target, prone on such a hit, until the start of the user\'s next turn', () => {
    const def = unbalancing();
    assert.equal((def.notAutomated ?? []).length, 0, JSON.stringify(def.notAutomated));
    const mods = def.hit.filter(e => e.kind === 'modifier') as Array<Extract<Effect, { kind: 'modifier' }>>;
    assert.deepEqual(mods.map(m => [m.modifier.applies, m.modifier.value, m.modifier.against, m.duration, m.who]), [
      ['attack', 3, { opportunity: true, vsCreature: 'target' }, 'sont', 'self'],
      ['damage', 3, { opportunity: true, vsCreature: 'target' }, 'sont', 'self'],
    ]);
    const g = def.hit.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.deepEqual([g.trigger.when, g.trigger.filter, g.trigger.then.effects, g.duration], ['hit', { onlyOther: 'target', opportunity: true }, [{ kind: 'knockProne', who: 'target' }], 'sont']);
    assert.ok(!def.hit.some(e => e.kind === 'knockProne'), 'the card\'s own hit does not knock prone');
  });

  it('the orc walks away (it cannot shift): the rogue\'s opportunity attack rolls +3, deals +3 and knocks it prone', () => {
    const r = unbalancingBoard();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'unbalancing-attack', targetIds: ['orc'] });
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'cannotShift'));
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(10).die(4, 3);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 7, y: 5 }, { x: 8, y: 5 }] } as never);
    const oa = oaOf(events, 'orc');
    assert.equal(oa.length, 1, 'one opportunity attack');
    assert.ok(oa[0].terms.some(t => /Unbalancing Attack/.test(t.label) && t.value === 3), oa[0].terms.map(t => `${t.label} ${t.value}`).join(' | '));
    assert.equal(oa[0].total, 10 + 14 + 3, 'd20 10 + basic 14 + Str 3');
    const dmg = evs(events, 'DamageApplied').filter(d => d.targetId === 'orc');
    assert.equal(dmg.length, 1, 'the opportunity attack dealt damage');
    assert.equal(dmg[0].amount, 3 + 4 + 3, '1d4 (3) + 4 + Str 3');
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'), 'knocked prone on the hit');
  });

  it('another creature\'s provoked opportunity attack gets nothing; the clock ends at the start of the rogue\'s next turn', () => {
    const r = unbalancingBoard();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'unbalancing-attack', targetIds: ['orc'] });
    r.endTurn();                                   // → orc
    r.endTurn();                                   // orc does nothing → goblin
    assert.equal(r.turn(), 'goblin');
    r.d20(10).die(4, 3);
    const events = r.do({ type: 'Move', actorId: 'goblin', path: [{ x: 5, y: 7 }, { x: 5, y: 8 }] } as never);
    const oa = oaOf(events, 'goblin');
    assert.equal(oa.length, 1);
    assert.ok(!oa[0].terms.some(t => /Unbalancing Attack/.test(t.label)), 'not the Unbalancing Attack target');
    assert.equal(r.at('goblin').conditions.some(c => c.kind === 'prone'), false);
    r.endTurn();
    assert.equal(r.turn(), 'rogue');
    assert.equal(r.at('rogue').conditions.filter(c => /Unbalancing Attack/.test(c.sourceLabel ?? '')).length, 0, 'the bonus and the prone rider are gone');
  });

  it('a miss with the opportunity attack knocks nothing prone', () => {
    const r = unbalancingBoard();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'unbalancing-attack', targetIds: ['orc'] });
    r.endTurn();
    r.d20(2);
    const events = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 7, y: 5 }, { x: 8, y: 5 }] } as never);
    const oa = oaOf(events, 'orc');
    assert.equal(oa.length, 1);
    assert.equal(oa[0].outcome, 'miss');
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), false);
  });

  it('the rogue\'s own later hit on the orc with an ordinary attack does not knock it prone', () => {
    const r = unbalancingBoard();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'unbalancing-attack', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'rogue' });
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'rogue', powerId: 'rogue-mba', targetIds: ['orc'] });
    assert.equal(oaOf(events, 'orc')[0].outcome, 'hit');
    assert.ok(!oaOf(events, 'orc')[0].terms.some(t => /Unbalancing Attack/.test(t.label)), 'no bonus outside an opportunity attack');
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), false);
  });
});

// ── 5. Cruel Cut Style: Furious Smash, Predator's Strike, Riposte Strike ─────────────────────────────────────────────

const CRUEL_CUT = "You gain a benefit with any of the following powers you possess.\rCleave (fighter): If no other enemies are adjacent to the target when you hit the target with this exploit, the target takes ongoing damage equal to your Wisdom modifier (save ends).\rFurious Smash (warlord): If your ally hits with the attack this exploit provides, the target takes ongoing damage equal to your Wisdom modifier (save ends).\rPredator's Strike (ranger): If your beast companion hits with this exploit against a creature granting combat advantage to it, instead of adding your Wisdom modifier to the damage roll, you can have the target take ongoing damage equal to your Wisdom modifier (save ends).\rRiposte Strike (rogue): If you hit with the riposte this exploit grants, the target takes ongoing damage equal to your Wisdom modifier (save ends).";
/** Wis 16: +3. */
const CC_AB = { str: 16, con: 12, dex: 18, int: 10, wis: 16, cha: 14 } as const;
const cruelCut = () => compileFeature({ id: 'cc', name: 'Cruel Cut Style', kind: 'feat', text: CRUEL_CUT } as never, { level: 5, abilities: { ...CC_AB } } as never);
/** The ongoing damage a Cruel Cut benefit lays: its source is the feat's owner (the label is the engine's "ongoing N"). */
const ccOngoing = (r: Runner, id: string, ownerId: string) => r.at(id).conditions.filter(c => c.kind === 'ongoing' && c.sourceId === ownerId);

describe('0.8.342 #5 Cruel Cut Style — every benefit compiles; each fires on what its own words name', () => {
  it('four segments, four automated lines, four triggers; nothing noted', () => {
    const f = cruelCut();
    assert.deepEqual(f.notAutomated, []);
    assert.equal(f.lines.length, 4);
    assert.ok(f.lines.every(l => l.verdict === 'automated'));
    assert.deepEqual(f.triggers.map(t => t.filter?.powerName), [['cleave'], ['riposte strike (counterattack)'], ['furious smash'], ["predator's strike", 'predator strike']]);
  });

  // ── Riposte Strike ──
  const RIPOSTE_HIT = '1[W] + Dexterity modifier damage. If the target attacks you before the start of your next turn and it is within reach, you can make a Strength vs. AC attack against It as an Immediate Interrupt.  On a hit, the target takes 1[W] + Strength modifier damage.';
  const riposte = (): PowerDef => compilePcPower({
    id: 'riposte-strike', name: 'Riposte Strike', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'],
    className: 'Rogue', target: 'One creature', attackLine: 'Dexterity vs. AC', hitLine: RIPOSTE_HIT, missLine: null, effectLine: null,
    computedAttackBonus: 20, computedDamageExpression: '1d4+4', targetDefense: null, type: 'Attack', level: 1, requirementLine: 'You must be wielding a light blade.',
  } as never, { level: 5, abilities: { ...CC_AB } } as never).def;
  const ripBoard = (): Runner => {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, className: 'rogue', abilities: { ...CC_AB }, weapon: dagger, powers: [riposte()], triggers: cruelCut().triggers }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    return r;
  };
  it('Riposte Strike: the card\'s own hit lays nothing; the riposte\'s hit lays ongoing 3 (save ends)', () => {
    const r = ripBoard();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'riposte-strike', targetIds: ['orc'] });
    assert.equal(ccOngoing(r, 'orc', 'rogue').length, 0, 'Riposte Strike\'s own hit is not the riposte');
    r.endTurn();
    r.d20(5, 15);                                   // the orc misses the rogue; the riposte hits
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['rogue'] });
    const counter = evs(events, 'AttackResolved').find(a => a.attackerId === 'rogue');
    assert.ok(counter && counter.outcome === 'hit', JSON.stringify(evs(events, 'AttackResolved')));
    const ongoing = ccOngoing(r, 'orc', 'rogue');
    assert.equal(ongoing.length, 1);
    assert.equal(ongoing[0].data?.amount, 3);
    assert.equal(ongoing[0].duration.kind, 'saveEnds');
  });

  // ── Furious Smash ──
  const FURIOUS_HIT = 'Strength modifier damage.  Choose an ally adjacent to you or the target.  The ally gains a power bonus to the next attack roll and damage roll that he or she makes against the target before the end of his or her next turn.  The power bonus equals your Charisma modifier.';
  const furious = (): PowerDef => compilePcPower({
    id: 'furious-smash', name: 'Furious Smash', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'],
    className: 'Warlord', target: 'One creature', attackLine: 'Strength vs. Fortitude', hitLine: FURIOUS_HIT, missLine: null, effectLine: null,
    computedAttackBonus: 20, computedDamageExpression: '3', targetDefense: null, type: 'Attack', level: 1,
  } as never, { level: 5, abilities: { ...CC_AB } } as never).def;
  /** Warlord 30, fighter 20, cleric 10, orc 0. The fighter stands beside the orc; the cleric does not. */
  const smashBoard = (): Runner => {
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      pc('warlord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, className: 'warlord', abilities: { ...CC_AB }, powers: [furious()], triggers: cruelCut().triggers }),
      pc('fighter', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'fighter-mba' })] }),
      pc('cleric', { pos: { x: 8, y: 7, elev: 0 }, initiativeBonus: 10, powers: [mba(10, '1d8+4', { id: 'cleric-mba', area: { kind: 'ranged', range: 10 }, attack: { vs: 'ac', bonus: 10, kind: 'ranged' } })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    return r;
  };
  const beneficiaryOf = (r: Runner): string | undefined => ['fighter', 'cleric'].find(id => r.at(id).conditions.some(c => c.kind === 'modifier' && /Furious Smash/.test(c.sourceLabel ?? '')));
  it('Furious Smash: the ally it names hits the target with its next attack — ongoing 3 (the warlord\'s Wisdom), save ends; once', () => {
    const r = smashBoard();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'warlord', powerId: 'furious-smash', targetIds: ['orc'] });
    const ally = beneficiaryOf(r);
    assert.ok(ally, 'an ally took the bonus');
    assert.equal(ccOngoing(r, 'orc', 'warlord').length, 0, 'the warlord\'s own hit lays nothing');
    r.untilTurn(ally!);
    r.d20(15);
    r.do({ type: 'Attack', actorId: ally!, powerId: `${ally}-mba`, targetIds: ['orc'] });
    const ongoing = ccOngoing(r, 'orc', 'warlord');
    assert.equal(ongoing.length, 1);
    assert.equal(ongoing[0].data?.amount, 3, 'the warlord\'s Wisdom modifier');
    assert.equal(ongoing[0].sourceId, 'warlord');
    // Once: a second hit by the same ally lays no second one.
    r.do({ type: 'SpendActionPoint', actorId: ally! });
    r.d20(15);
    r.do({ type: 'Attack', actorId: ally!, powerId: `${ally}-mba`, targetIds: ['orc'] });
    assert.equal(ccOngoing(r, 'orc', 'warlord').length, 1);
  });

  it('Furious Smash: an ally the power did NOT name hits the target — nothing; the named ally\'s hit after its next turn — nothing', () => {
    const r = smashBoard();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'warlord', powerId: 'furious-smash', targetIds: ['orc'] });
    const ally = beneficiaryOf(r)!;
    const other = ally === 'fighter' ? 'cleric' : 'fighter';
    r.untilTurn(other);
    r.d20(15);
    r.do({ type: 'Attack', actorId: other, powerId: `${other}-mba`, targetIds: ['orc'] });
    assert.equal(ccOngoing(r, 'orc', 'warlord').length, 0, 'not the attack the exploit provides');
    // The named ally lets its next turn pass without attacking; its hit next round is past the clock.
    r.untilTurn(ally);
    r.endTurn();
    r.untilTurn(ally);
    r.d20(15);
    r.do({ type: 'Attack', actorId: ally, powerId: `${ally}-mba`, targetIds: ['orc'] });
    assert.equal(ccOngoing(r, 'orc', 'warlord').length, 0, 'the watch ended with the ally\'s next turn');
  });

  // ── Predator's Strike ──
  const predatorStrike = (): PowerDef => power({
    id: 'pw-predator', name: 'Predator Strike', keywords: ['beast', 'martial'],
    area: { kind: 'melee', reach: 1, origin: 'beast' }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee' },
    // 1[B] + the beast's Strength + the ranger's Wisdom, as the sheet totals it: 10 flat for the test.
    hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }],
  });
  const predBoard = (): Runner => {
    const beast = monster('beast', { name: 'Wolf', side: 'party', controller: 'host', pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 3, maxHp: 40, companion: { kind: 'beast', acts: 'ownersTurn' }, powers: [mba(20, '1d6+2', { id: 'pw-bite', name: 'Bite' })] });
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, className: 'ranger', abilities: { ...CC_AB }, powers: [predatorStrike()], companions: [beast], triggers: cruelCut().triggers }),
      monster('orc', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    return r;
  };
  const dealt = (events: EncounterEvent[]) => evs(events, 'DamageApplied').filter(d => d.targetId === 'orc').reduce((n, d) => n + d.amount, 0);
  it('Predator\'s Strike against a creature granting combat advantage: the Wisdom modifier comes off the roll (10 → 7) and the target takes ongoing 3 (save ends)', () => {
    const r = predBoard();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', sourceId: 'ranger', effect: { kind: 'condition', condition: 'grantingAdvantage', duration: 'encounter' } } as never);
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-predator', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved')[0].ca, true);
    assert.equal(dealt(events), 7);
    const ongoing = ccOngoing(r, 'orc', 'ranger');
    assert.equal(ongoing.length, 1);
    assert.equal(ongoing[0].data?.amount, 3);
  });
  it('without combat advantage the card deals its printed 10 and lays nothing', () => {
    const r = predBoard();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-predator', targetIds: ['orc'] });
    assert.equal(evs(events, 'AttackResolved')[0].ca, false);
    assert.equal(dealt(events), 10);
    assert.equal(ccOngoing(r, 'orc', 'ranger').length, 0);
  });
});

// ── 6. Mark of the Vigilante: what is shown matches what is applied ──────────────────────────────────────────────────

const vigilante = (): PowerDef => compilePcPower({
  id: 'mark-of-the-vigilante', name: 'Mark of the Vigilante', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', keywords: ['Fear', 'Stance'],
  className: null, target: null, attackLine: null, hitLine: null, missLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility', level: 1,
  effectLine: 'You assume a stance, the mark of the vigilante. Until the stance ends, you gain the following benefits.\r* Whenever you hit an enemy with a melee or ranged attack, you can mark the enemy until the end of your next turn.\r* You gain a +2 power bonus to all defenses against opportunity attacks that you provoke by moving.',
} as never, { level: 5, abilities: { ...CC_AB } } as never).def;

describe('0.8.342 #6 Mark of the Vigilante — +2 only against opportunity attacks provoked by moving, and said so', () => {
  const board = (): Runner => {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('merrisara', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, abilities: { ...CC_AB }, defenses: { ac: 20, fort: 16, ref: 17, will: 15 }, powers: [vigilante(), mba(10, '1d8+4', { id: 'm-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 300, powers: [monsterAttack('Slam', 10, 'ac', '1d8+3', { basic: 'melee' })] }),
    ] }));
    r.start();
    return r;
  };
  it('the stance\'s log line, condition chip and hero-card defences say what is applied', () => {
    const r = board();
    const events = r.do({ type: 'UsePower', actorId: 'merrisara', powerId: 'mark-of-the-vigilante' });
    const lines = describeEvents(r.state, events, { side: 'party' }).map(l => l.text);
    assert.ok(lines.some(t => /gains \+2 to all defences against opportunity attacks provoked by moving/.test(t)), lines.join(' | '));
    assert.ok(!lines.some(t => /gains \+2 to all defences(?! against)/.test(t)), 'never an unscoped "+2 to all defences"');
    const me = view(r.state, 'party').combatants.find(c => c.id === 'merrisara')!;
    assert.deepEqual(me.effectiveDefenses, { ac: 20, fort: 16, ref: 17, will: 15 }, 'the standing defences carry no +2');
    const chip = me.conditions.find(c => c.kind === 'defenseBonus');
    assert.ok(chip && /against opportunity attacks provoked by moving/.test(chip.label), chip?.label);
  });
  it('the orc\'s ordinary attack meets AC 20; the opportunity attack she provokes by walking away meets AC 22', () => {
    const r = board();
    r.do({ type: 'UsePower', actorId: 'merrisara', powerId: 'mark-of-the-vigilante' });
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(10);
    const swing = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['merrisara'] });
    const hit = evs(swing, 'AttackResolved').find(a => a.attackerId === 'orc');
    assert.ok(hit, 'the orc attacked');
    assert.equal(hit!.defenseValue, 20);
    r.endTurn();
    assert.equal(r.turn(), 'merrisara');
    r.d20(10);
    const walk = r.do({ type: 'Move', actorId: 'merrisara', path: [{ x: 4, y: 5 }, { x: 3, y: 5 }] } as never);
    const oa = evs(walk, 'AttackResolved').find(a => a.attackerId === 'orc');
    assert.ok(oa, 'the orc took its opportunity attack');
    assert.equal(oa!.defenseValue, 22);
  });
});

// ── 7. Pitted Flowstone ──────────────────────────────────────────────────────────────────────────────────────────────

/** The compendium's rows (ID_FMP_MAGIC_ITEM_149902.9 / .19 / .29). */
const flowstone = (tier: 'heroic' | 'paragon' | 'epic') => {
  const n = tier === 'heroic' ? 5 : tier === 'paragon' ? 10 : 15;
  return compileItem({ id: `flowstone-${tier}`, name: `Pitted Flowstone (${tier} tier)`, level: tier === 'heroic' ? 9 : tier === 'paragon' ? 19 : 29, fields: {
    Power: 'Utility Power * Encounter (Immediate Reaction Action)\rTrigger: You take acid damage from an enemy attack.\rEffect: You shift up to half your speed.',
    Property: `You can shift through enemies' spaces. Once per turn, you can deal ${n} acid damage to an enemy when you enter its space by shifting.`,
    'Item Slot': 'Primordial shard', 'Magic Item Type': 'Wondrous Item',
  } } as never, { level: 9, abilities: { ...CC_AB }, className: 'rogue' } as never);
};
const quickStep = (): PowerDef => power({ id: 'pw-quick', name: 'Quick Step', keywords: ['martial'], action: 'move', effect: [{ kind: 'shift', squares: 3, who: 'self' }] } as never);
/** A shift with a rider after it (round 2: the rider waits for the parked walk). */
const steadyStep = (): PowerDef => power({ id: 'pw-steady', name: 'Steady Step', keywords: ['martial'], action: 'move', effect: [{ kind: 'shift', squares: 3, who: 'self' }, { kind: 'defenseBonus', value: 2, which: 'all', duration: 'eont', who: 'self' }] } as never);
/** The hero at (2,5) with the orc at (3,5) and the goblin at (4,5) in a row; the seat answers its own windows. */
function flowBoard(withStone = true, controller: 'player:a' | 'host' = 'player:a'): Runner {
  const item = flowstone('heroic');
  const r = runner(encounter({
    options: { autoPlayerReactions: false },
    battlefield: arena(12, 10),
    combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 40, controller, speed: 6, powers: [quickStep(), steadyStep(), ...item.powers.map(p => p.def)],
        ...(withStone ? { traits: item.property!.traits, triggers: item.property!.triggers } : {}) }),
      monster('orc', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200 }),
      monster('goblin', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 4, maxHp: 200 }),
    ],
  }));
  r.start();
  return r;
}
const THROUGH_BOTH = [{ x: 3, y: 5 }, { x: 4, y: 5 }, { x: 5, y: 5 }];
const shiftWindow = (r: Runner): Extract<Decision, { kind: 'moveDestination' }> => {
  const opened = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-quick' });
  const d = evs(opened, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
  assert.ok(d, 'the shift asks the seat where');
  return d!;
};
const acidOffers = (r: Runner) => r.state.pendingDecisions.filter(d => d.kind === 'reaction' && d.forId === 'hero' && d.trigger === 'movedThroughEnemy') as Array<Extract<Decision, { kind: 'reaction' }>>;
const acidOn = (r: Runner, id: string) => r.log.filter(e => e.body.type === 'DamageApplied' && e.body.targetId === id && e.body.damageType.includes('acid')).length;

describe('0.8.342 #7 Pitted Flowstone — shift through enemies; once a turn, acid on the enemy you choose', () => {
  it('every line compiles: the trait, the acid trigger at the tier\'s number, the reaction shift', () => {
    for (const [tier, n] of [['heroic', 5], ['paragon', 10], ['epic', 15]] as const) {
      const item = flowstone(tier);
      assert.ok(item.lines.every(l => l.verdict === 'automated'), JSON.stringify(item.lines));
      assert.deepEqual(item.property!.traits, ['shiftThroughEnemies']);
      const t = item.property!.triggers[0];
      assert.deepEqual([t.when, t.filter, t.offer, t.then.effects], ['movedThroughEnemy', { moveMode: ['shift'], oncePerAnyTurn: true }, true,
        [{ kind: 'damage', damage: { flat: n, type: ['acid'], auto: true }, who: 'target' }]]);
      assert.equal(item.powers[0].def.trigger?.when, 'takesDamage');
    }
  });

  it('a shift may pass through both enemies along the seat\'s route; without the stone it may not', () => {
    const r = flowBoard();
    const d = shiftWindow(r);
    assert.equal(r.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, path: THROUGH_BOTH }).legal, true);
    assert.ok(d.candidates.some(c => c.x === 5 && c.y === 5), 'the square past both enemies is offered');
    assert.equal(r.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, path: [{ x: 3, y: 5 }] }).legal, false, 'never ending in an enemy\'s space');
    const plain = flowBoard(false);
    const d2 = shiftWindow(plain);
    assert.equal(plain.check({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d2.id, path: THROUGH_BOTH }).legal, false);
  });

  // Round 2: the offer is made as the shift ENTERS the enemy's space — the walk holds there for the seat's answer.
  const at = (r: Runner) => ({ x: r.at('hero').pos.x, y: r.at('hero').pos.y });
  it('the shift stops on the orc’s square for the offer; the seat lets the orc pass, the walk goes on, and it takes the goblin', () => {
    const r = flowBoard();
    const d = shiftWindow(r);
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, path: THROUGH_BOTH });
    assert.deepEqual(at(r), { x: 3, y: 5 }, 'standing in the orc’s space, mid-shift');
    let offers = acidOffers(r);
    assert.deepEqual(offers.map(o => o.otherId), ['orc'], 'one offer, for the enemy just entered');
    assert.ok(offers[0].pending?.walk, 'the walk is parked on the window');
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: offers[0].id });
    assert.deepEqual(at(r), { x: 4, y: 5 }, 'the walk went on into the goblin’s space');
    offers = acidOffers(r);
    assert.deepEqual(offers.map(o => o.otherId), ['goblin']);
    r.do({ type: 'React', actorId: 'hero', decisionId: offers[0].id, powerId: offers[0].options[0].powerId });
    assert.deepEqual(at(r), { x: 5, y: 5 }, 'and on to the route’s end');
    assert.equal(acidOffers(r).length, 0);
    assert.equal(acidOn(r, 'orc'), 0);
    assert.equal(acidOn(r, 'goblin'), 1);
    assert.equal(r.at('goblin').hp, 195);
    const walked = (r.at('hero').history.lastMovePath ?? []).map(c => ({ x: c.x, y: c.y }));
    assert.deepEqual(walked, [{ x: 2, y: 5 }, ...THROUGH_BOTH], 'one shift, the route as named');
  });

  it('once per turn: taking the orc’s offer, the goblin is not offered; the shift ends where it was aimed', () => {
    const r = flowBoard();
    const d = shiftWindow(r);
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, path: THROUGH_BOTH });
    const offers = acidOffers(r);
    r.do({ type: 'React', actorId: 'hero', decisionId: offers[0].id, powerId: offers[0].options[0].powerId });
    assert.deepEqual(at(r), { x: 5, y: 5 });
    assert.equal(acidOffers(r).length, 0, 'the goblin is not offered');
    assert.equal(acidOn(r, 'orc'), 1);
    assert.equal(acidOn(r, 'goblin'), 0);
  });

  it('what the power does after the shift waits for the walk to finish (its rest rides the parked window)', () => {
    const r = flowBoard();
    const opened = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-steady' });
    const d = evs(opened, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination')!;
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, path: THROUGH_BOTH });
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'defenseBonus'), false, 'not yet: the walk stands on the orc’s square');
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: acidOffers(r)[0].id });
    r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: acidOffers(r)[0].id });
    assert.deepEqual(at(r), { x: 5, y: 5 });
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'defenseBonus'), true, 'landed once the walk was done');
  });

  it('a window the seat lets lapse (the host’s default) declines and the walk goes on', () => {
    const r = flowBoard();
    const d = shiftWindow(r);
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, path: THROUGH_BOTH });
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: acidOffers(r)[0].id, choice: 'default' });
    assert.deepEqual(at(r), { x: 4, y: 5 });
    assert.equal(acidOn(r, 'orc'), 0);
  });

  it('an owner the engine answers for (the host-run hero) takes the first enemy entered, once — the route decides which', () => {
    const r = flowBoard(true, 'host');
    const d = shiftWindow(r);
    // The table's automatic reactions switched on once the route is asked for (with them on, the engine aims the shift).
    r.state.options.autoPlayerReactions = true;
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, path: THROUGH_BOTH });
    assert.equal(acidOffers(r).length, 0, 'no window: taken at once');
    assert.equal(acidOn(r, 'orc'), 1);
    assert.equal(acidOn(r, 'goblin'), 0);
  });

  it('a walk still cannot pass through an enemy\'s space', () => {
    const r = flowBoard();
    const refused = r.check({ type: 'Move', actorId: 'hero', path: THROUGH_BOTH, mode: 'walk' } as never);
    assert.equal(refused.legal, false);
    assert.ok(refused.reasons.some(x => /occupied by orc/.test(x)), refused.reasons.join('; '));
  });
});

// ── Round 2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('0.8.342 round 2 #1 Furious Smash — the ally\'s bonus is for its next attack against THE TARGET', () => {
  const FURIOUS = 'Strength modifier damage.  Choose an ally adjacent to you or the target.  The ally gains a power bonus to the next attack roll and damage roll that he or she makes against the target before the end of his or her next turn.  The power bonus equals your Charisma modifier.';
  const smash = (): PowerDef => compilePcPower({
    id: 'furious-smash', name: 'Furious Smash', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'],
    className: 'Warlord', target: 'One creature', attackLine: 'Strength vs. Fortitude', hitLine: FURIOUS, missLine: null, effectLine: null,
    computedAttackBonus: 20, computedDamageExpression: '3', targetDefense: null, type: 'Attack', level: 1,
  } as never, { level: 5, abilities: { ...CC_AB } } as never).def;

  it('compiles: Cha +2 to the attack and the damage roll, one use, scoped to the power\'s target (`against { from: target }`)', () => {
    const choose = smash().hit.find(e => e.kind === 'choose') as Extract<Effect, { kind: 'choose' }>;
    const mods = choose.then.filter(e => e.kind === 'modifier') as Array<Extract<Effect, { kind: 'modifier' }>>;
    assert.deepEqual(mods.map(m => [m.modifier.applies, m.modifier.value, m.modifier.against, m.oneUse, m.duration, m.who]), [
      ['attack', 2, { from: 'target' }, true, 'eotnt', 'ally'],
      ['damage', 2, { from: 'target' }, true, 'eotnt', 'ally'],
    ]);
  });

  it('the fighter\'s swing at the goblin gets nothing and keeps the bonus; its swing at the orc gets +2 and spends it', () => {
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      pc('warlord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, className: 'warlord', abilities: { ...CC_AB }, powers: [smash()] }),
      pc('fighter', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'fighter-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      monster('goblin', { pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: -1, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'warlord', powerId: 'furious-smash', targetIds: ['orc'] });
    assert.ok(r.at('fighter').conditions.some(c => c.kind === 'modifier' && /Furious Smash/.test(c.sourceLabel ?? '')), 'the fighter took the bonus');
    r.untilTurn('fighter');
    r.d20(10);
    const atGoblin = evs(r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['goblin'] }), 'AttackResolved')[0];
    assert.ok(!atGoblin.terms.some(t => /Furious Smash/.test(t.label)), atGoblin.terms.map(t => t.label).join(' | '));
    assert.equal(r.at('fighter').conditions.filter(c => c.kind === 'modifier' && /Furious Smash/.test(c.sourceLabel ?? '')).length, 2, 'not spent on the goblin');
    r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(10);
    const atOrc = evs(r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] }), 'AttackResolved')[0];
    assert.ok(atOrc.terms.some(t => /Furious Smash/.test(t.label) && t.value === 2), atOrc.terms.map(t => `${t.label} ${t.value}`).join(' | '));
    assert.equal(r.at('fighter').conditions.filter(c => c.kind === 'modifier' && /Furious Smash/.test(c.sourceLabel ?? '')).length, 0, 'spent on the orc');
  });
});

describe('0.8.342 round 2 #2 a resumed delay rewrites the initiative count (RC p.241: "its initiative changes to the new position")', () => {
  it('after the goblin (11) and before the kobold (5): the hero\'s 20 becomes 10, and a creature joining later sorts it there', () => {
    const r = fourInOrder();
    r.start();
    assert.equal(r.state.initiative.hero, 20);
    r.do({ type: 'Delay', actorId: 'hero', afterId: 'goblin' });
    r.endTurn();                                   // orc
    const events = r.endTurn();                    // goblin → the hero
    assert.equal(r.turn(), 'hero');
    assert.equal(r.state.initiative.hero, 10);
    assert.ok(evs(events, 'Note').some(n => /hero's initiative is now 10/.test(n.text)));
    assert.equal(view(r.state, 'party').combatants.find(c => c.id === 'hero')!.initiative, 10, 'the tracker reads the new count');
    // A wolf joins the fight (initiative 3 + 10 = 13): the order is sorted by count again and the hero keeps its place.
    r.do({ type: 'AddCombatant', actorId: 'host', setup: monster('wolf', { pos: { x: 10, y: 8, elev: 0 }, initiativeBonus: 3, alerted: true }) });
    assert.deepEqual(r.state.order, ['orc', 'wolf', 'goblin', 'hero', 'kobold']);
  });

  it('Act now between two counts one apart takes the half between (orc 15, goblin 14 → 14.5)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 4 }),
    ] }));
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    r.endTurn();                                   // orc → goblin's turn starts
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    assert.deepEqual(r.state.order, ['orc', 'hero', 'goblin']);
    assert.equal(r.state.initiative.hero, 14.5);
  });

  it('a lapsed delay keeps its count (RC: "its initiative remains where it was")', () => {
    const r = fourInOrder();
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    r.endTurn(); r.endTurn(); r.endTurn();         // orc, goblin, kobold → round 2, the hero's own slot
    assert.equal(r.turn(), 'hero');
    assert.equal(r.state.initiative.hero, 20);
  });
});
