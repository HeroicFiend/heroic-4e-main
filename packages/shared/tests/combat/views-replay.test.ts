/**
 * Rules battery — spoiler-safe views and deterministic replay.
 * Contract: ENGINE-SEMANTICS.md (Views and replay).
 *
 * This file builds its EncounterSetup by hand (mirroring the harness
 * defaults) because `replay` needs the setup object that `encounter()`
 * hides inside itself.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, ev, evs, mba, monster, pathTo, pc, power, runner, type Runner } from './harness.js';
import { createEncounter, replay, view } from '../../src/combat/index.js';
import type { Command, EncounterSetup, PowerDef } from '../../src/combat/index.js';

/** The harness's `encounter()` defaults, spelled out so replay can reuse them. */
function setupOf(combatants: EncounterSetup['combatants'], over: Partial<EncounterSetup> = {}): EncounterSetup {
  return {
    seed: 42,
    battlefield: arena(),
    combatants,
    objects: [],
    options: {
      mode: 'delve',
      exploration: false,
      autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
      knockOutPolicy: 'kill',
      reactionWindowMs: 0,
      autoPlayerReactions: true,
    },
    ...over,
  };
}

const strike = (id: string, flat: number): PowerDef => power({
  id, name: 'Strike', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat, type: [] } }],
});

const encPower = (id: string): PowerDef => power({
  id, name: 'Sure Strike', usage: { kind: 'encounter' }, keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 6, type: [] } }],
});

describe('Player views (semantics: Views)', () => {
  /** Party hero + a seen orc + an unseen orc in a held room. */
  function viewSetup(): EncounterSetup {
    return setupOf([
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [strike('pw-strike', 6), encPower('pw-enc')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      monster('lurker', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1, alerted: false, hidden: true }),
    ], {
      battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: [], status: 'held', members: ['lurker'] }] }),
    });
  }

  it('the party view hides an enemy nobody has seen', () => {
    // GIVEN
    const r = runner(createEncounter(viewSetup()));
    r.start();
    // WHEN
    const v = view(r.state, 'party');
    // THEN
    assert.equal(v.combatants.some(c => c.id === 'lurker'), false);
    assert.equal(v.combatants.some(c => c.id === 'orc'), true);
  });

  it('the party view shows an enemy wound band but never its hit points', () => {
    // GIVEN
    const r = runner(createEncounter(viewSetup()));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 20, type: [] } } });
    // WHEN
    const v = view(r.state, 'party');
    const orc = v.combatants.find(c => c.id === 'orc');
    // THEN
    assert.ok(orc);
    assert.equal(orc.wound, 'bloodied');
    assert.equal(orc.bloodied, true);
    assert.equal(orc.hp, undefined);
    assert.equal(orc.defenses, undefined);
  });

  it('the party view shows its own side hit points, actions and powers', () => {
    // GIVEN
    const r = runner(createEncounter(viewSetup()));
    r.start();
    // WHEN
    const v = view(r.state, 'party');
    const hero = v.combatants.find(c => c.id === 'hero');
    // THEN
    assert.ok(hero);
    assert.equal(hero.hp, 31);
    assert.equal(hero.maxHp, 31);
    assert.ok(hero.actions, 'own side carries the action budget');
    assert.ok(hero.powers && hero.powers.length === 2);
    assert.ok(hero.effectiveDefenses, 'own side carries the condition-adjusted defences');
  });

  it('an expended power is shown as unusable with a reason', () => {
    // GIVEN
    const r = runner(createEncounter(viewSetup()));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-enc', targetIds: ['orc'] });
    // WHEN
    const v = view(r.state, 'party');
    const power2 = v.combatants.find(c => c.id === 'hero')?.powers?.find(p => p.id === 'pw-enc');
    // THEN
    assert.ok(power2);
    assert.equal(power2.expended, true);
    assert.equal(power2.usable, false);
    assert.match(power2.whyNot ?? '', /expended|used/i);
  });

  it('a power whose action is gone is shown as unusable', () => {
    // GIVEN
    const r = runner(createEncounter(viewSetup()));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-strike', targetIds: ['orc'] });
    // WHEN
    const v = view(r.state, 'party');
    const strikeView = v.combatants.find(c => c.id === 'hero')?.powers?.find(p => p.id === 'pw-strike');
    // THEN
    assert.ok(strikeView);
    assert.equal(strikeView.expended, false);
    assert.equal(strikeView.usable, false);
    assert.match(strikeView.whyNot ?? '', /action|standard/i);
  });

  it('effective defences in the view include the condition math', () => {
    // GIVEN — unconscious is −5 to every defence
    const r = runner(createEncounter(viewSetup()));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    // WHEN
    const v = view(r.state, 'party');
    const hero = v.combatants.find(c => c.id === 'hero');
    // THEN
    assert.ok(hero?.effectiveDefenses);
    assert.equal(hero.effectiveDefenses.ac, 13);
  });

  it('the enemy view is symmetric: it hides the party hit points', () => {
    // GIVEN
    const r = runner(createEncounter(viewSetup()));
    r.start();
    // WHEN
    const v = view(r.state, 'enemy');
    const hero = v.combatants.find(c => c.id === 'hero');
    const orc = v.combatants.find(c => c.id === 'orc');
    // THEN
    assert.ok(hero);
    assert.equal(hero.hp, undefined);
    assert.ok(orc);
    assert.equal(orc.hp, 30);
  });

  it('hidden objects are left out of the view', () => {
    // GIVEN
    const setup = setupOf([
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ], {
      objects: [
        { id: 'obj-chest', kind: 'chest', label: 'Chest', cells: [{ x: 5, y: 5 }], hidden: false },
        { id: 'obj-secret', kind: 'custom', label: 'Secret Door', cells: [{ x: 6, y: 5 }], hidden: true, perceptionDc: 25 },
      ],
    });
    const r = runner(createEncounter(setup));
    r.start();
    // WHEN
    const v = view(r.state, 'party');
    // THEN
    assert.equal(v.objects.some(o => o.id === 'obj-chest'), true);
    assert.equal(v.objects.some(o => o.id === 'obj-secret'), false);
  });

  it('decisions are filtered to the viewer own combatants', () => {
    // GIVEN — a player-seated hero gets an opportunity-attack decision
    const setup = setupOf([
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1' }),
    ], {
      options: {
        mode: 'delve', exploration: false,
        autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
        knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false,
      },
    });
    const r = runner(createEncounter(setup));
    r.start();
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' });
    // WHEN
    const party = view(r.state, 'party');
    const enemy = view(r.state, 'enemy');
    // THEN
    assert.equal(party.decisions.length, 1);
    assert.equal(party.decisions[0].forId, 'hero');
    assert.equal(enemy.decisions.length, 0);
  });

  it('the view reports the phase, round and whose turn it is', () => {
    // GIVEN
    const r = runner(createEncounter(viewSetup()));
    r.start();
    // WHEN
    const v = view(r.state, 'party');
    // THEN
    assert.equal(v.phase, 'combat');
    assert.equal(v.round, 1);
    assert.equal(v.turnId, 'hero');
    assert.equal(v.combatants.find(c => c.id === 'hero')?.isTurn, true);
  });
});

/**
 * Update 1 (S4, the seat): what the bar, the picker and the hero card read out of the view — the
 * cards the engine carries and the sheet's list never had, and the resources they spend.
 */
describe('Player views — resources, charges and the cards the engine owns (S4)', () => {
  const potion = (id: string): PowerDef => power({
    id, name: 'Potion of Vigor', kind: 'utility', action: 'minor',
    usage: { kind: 'consumable', charges: 2, consume: 'drink' },
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'heal', amount: 10, who: 'self' }],
  });

  const retired = (id: string): PowerDef => power({
    id, name: 'Magic Weapon', usage: { kind: 'removed', reason: 'errata' },
    kind: 'utility', action: 'standard',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'attackBonus', value: 1, duration: 'eont', who: 'self' }],
  });

  const augmentable = (id: string): PowerDef => ({
    ...power({
      id, name: 'Mind Thrust', keywords: ['psionic', 'implement', 'augmentable'],
      usage: { kind: 'atWill', pool: 'pp' },
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'will', bonus: 8, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['psychic'] } }],
    }),
    augments: [
      { cost: 1, hit: [{ kind: 'damage', damage: { dice: '2d6', type: ['psychic'] } }] },
      { cost: 4, hit: [{ kind: 'damage', damage: { dice: '4d6', type: ['psychic'] } }] },
    ],
  });

  const beacon = (id: string): PowerDef => power({
    id, name: 'Beacon of Penance', kind: 'utility', action: 'standard', usage: { kind: 'daily' },
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{
      kind: 'grantedAction', action: 'minor', who: 'self', duration: 'encounter',
      effects: [{ kind: 'heal', amount: 5, who: 'self' }],
    }],
  });

  function seatSetup(powers: PowerDef[], over: Record<string, unknown> = {}): EncounterSetup {
    return setupOf([
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers, ...over }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ]);
  }

  const heroOf = (r: Runner) => view(r.state, 'party').combatants.find(c => c.id === 'hero');

  it('a card the errata removed is not on the bar at all', () => {
    // GIVEN a hero holding a retired card beside a live one.
    const r = runner(createEncounter(seatSetup([strike('pw-strike', 6), retired('pw-gone')])));
    r.start();
    // WHEN the seat reads its own view.
    const hero = heroOf(r);
    // THEN the retired card is absent — not listed-but-greyed.
    assert.ok(hero?.powers);
    assert.equal(hero.powers.some(x => x.id === 'pw-gone'), false);
    assert.equal(hero.powers.some(x => x.id === 'pw-strike'), true);
  });

  it("a consumable carries its charges, and the bar sees them count down", () => {
    // GIVEN a two-charge potion on the belt.
    const r = runner(createEncounter(seatSetup([strike('pw-strike', 6), potion('pw-potion')], { maxHp: 40, hp: 12 })));
    r.start();
    const before = heroOf(r)?.powers?.find(x => x.id === 'pw-potion');
    assert.equal(before?.usage.kind, 'consumable');
    assert.equal(before?.usesLeft, 2);
    // WHEN one charge is drunk.
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-potion' });
    // THEN the view says one is left and the card is still on the bar.
    const after = heroOf(r)?.powers?.find(x => x.id === 'pw-potion');
    assert.equal(after?.usesLeft, 1);
    assert.equal(after?.expended, false);
  });

  it('the psionic pool and its maximum ride on the own-side view', () => {
    // GIVEN a hero with a four-point pool.
    const r = runner(createEncounter(seatSetup([augmentable('pw-mind')], { powerPoints: 4 })));
    r.start();
    assert.equal(heroOf(r)?.pools?.pp, 4);
    assert.equal(heroOf(r)?.poolMax?.pp, 4);
    // WHEN a two-point tier is paid for.
    r.d20(18); r.die(6, 3, 3);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mind', targetIds: ['orc'], options: { augment: 1 } });
    // THEN the hero card reads the pool down, the maximum unchanged.
    assert.equal(heroOf(r)?.pools?.pp, 3);
    assert.equal(heroOf(r)?.poolMax?.pp, 4);
    // …and the enemy view is told nothing about it.
    assert.equal(view(r.state, 'enemy').combatants.find(c => c.id === 'hero')?.pools, undefined);
  });

  it("an augmentable card lists its printed tiers' costs for the picker", () => {
    // GIVEN the same card.
    const r = runner(createEncounter(seatSetup([augmentable('pw-mind')], { powerPoints: 4 })));
    r.start();
    // WHEN the seat reads it.
    const mind = heroOf(r)?.powers?.find(x => x.id === 'pw-mind');
    // THEN the tiers are there, cheapest first, cost only — the picker offers 0 beside them.
    assert.deepEqual(mind?.augments, [{ cost: 1 }, { cost: 4 }]);
    // …and an ordinary card carries none.
    assert.equal(heroOf(r)?.powers?.find(x => x.id === 'pw-mind')?.poolCost, undefined);
  });

  it('a granted card is on the bar marked granted, with the clock that keeps it there', () => {
    // GIVEN a daily that hands its user a minor-action option for the encounter.
    const r = runner(createEncounter(seatSetup([beacon('pw-beacon'), strike('pw-strike', 6)], { maxHp: 60, hp: 20 })));
    r.start();
    assert.equal(heroOf(r)?.powers?.some(x => x.granted), false);
    // WHEN the daily is used.
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-beacon' });
    // THEN the temporary card is on the bar with its clock spelled out.
    const granted = heroOf(r)?.powers?.find(x => x.granted);
    assert.ok(granted, 'the granted card is listed');
    assert.equal(granted.name, 'Beacon of Penance');
    assert.equal(granted.action, 'minor');
    assert.match(granted.grantedLabel ?? '', /encounter/i);
  });

  it("the item-daily budget rides along, and a spent budget greys the card with the reason", () => {
    // GIVEN a magic item's daily power.
    const bracers = power({
      id: 'pw-bracers', name: 'Bracers of Archery (power)', kind: 'utility', action: 'minor',
      usage: { kind: 'itemDaily' },
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'attackBonus', value: 2, duration: 'eont', who: 'self' }],
    });
    const r = runner(createEncounter(seatSetup([bracers, strike('pw-strike', 6)])));
    r.start();
    assert.deepEqual(heroOf(r)?.itemDailies, { used: 0, allowed: 1 });
    // WHEN the one use before a milestone is spent.
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-bracers' });
    // THEN the budget shows spent…
    assert.deepEqual(heroOf(r)?.itemDailies, { used: 1, allowed: 1 });
    // …and a SECOND item daily on the same bar is greyed for the budget, not for the card.
    const other = power({
      id: 'pw-other', name: 'Cloak of Displacement (power)', kind: 'utility', action: 'minor',
      usage: { kind: 'itemDaily' },
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'attackBonus', value: 1, duration: 'eont', who: 'self' }],
    });
    const r2 = runner(createEncounter(seatSetup([bracers, other, strike('pw-strike', 6)])));
    r2.start();
    r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-bracers' });
    const cloak = heroOf(r2)?.powers?.find(x => x.id === 'pw-other');
    assert.equal(cloak?.expended, false);
    assert.equal(cloak?.usable, false);
    assert.match(cloak?.whyNot ?? '', /item daily/i);
  });
});

describe('Replay determinism (semantics: Replay)', () => {
  /** A twelve-command scenario: moves, hits, misses, a crit, a save, a
   *  death save and a recharge. */
  function scenario(): { setup: EncounterSetup; run: (r: Runner) => Command[] } {
    const breath = power({
      id: 'pw-breath', name: 'Breath', usage: { kind: 'recharge', value: 5 },
      area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 8, kind: 'close' },
      hit: [{ kind: 'damage', damage: { flat: 4, type: ['acid'] } }],
    });
    const setup = setupOf([
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 31, powers: [strike('pw-strike', 6), encPower('pw-enc')] }),
      pc('ally', { pos: { x: 2, y: 7, elev: 0 }, initiativeBonus: 6, maxHp: 24 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 3, maxHp: 40, powers: [mba(6, '1d8+3'), breath], expendedPowerIds: ['pw-breath'] }),
    ]);
    const run = (r: Runner): Command[] => {
      const cmds: Command[] = [];
      const push = (c: Command) => { cmds.push(c); r.do(c); };
      push({ type: 'StartEncounter', actorId: 'host' });
      push({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 5), cell(5, 5)), mode: 'walk' });
      r.d20(20);                                    // a crit
      push({ type: 'Attack', actorId: 'hero', powerId: 'pw-strike', targetIds: ['orc'] });
      push({ type: 'EndTurn', actorId: 'hero' });
      push({ type: 'TotalDefense', actorId: 'ally' });
      r.die(6, 6);                                  // the orc's recharge succeeds
      push({ type: 'EndTurn', actorId: 'ally' });
      r.d20(15); r.die(8, 4);                       // the orc hits the hero
      push({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
      push({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
      push({ type: 'EndTurn', actorId: 'orc' });
      r.d20(4);                                     // the hero's save fails
      push({ type: 'EndTurn', actorId: 'hero' });
      push({ type: 'SetHp', actorId: 'host', targetId: 'ally', hp: 0 });
      push({ type: 'EndTurn', actorId: 'ally' });
      push({ type: 'EndTurn', actorId: 'orc' });
      r.d20(9, 12);                                 // the hero's save fails, the ally's death save
      push({ type: 'EndTurn', actorId: 'hero' });
      return cmds;
    };
    return { setup, run };
  }

  it('a replay of the command and die logs reproduces the state exactly', () => {
    // GIVEN
    const { setup, run } = scenario();
    const r = runner(createEncounter(setup));
    // WHEN
    const commands = run(r);
    const replayed = replay(setup, commands, r.state.rngLog);
    // THEN
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
  });

  it('a replay consumes exactly the dice that were recorded', () => {
    // GIVEN
    const { setup, run } = scenario();
    const r = runner(createEncounter(setup));
    // WHEN
    const commands = run(r);
    const replayed = replay(setup, commands, r.state.rngLog);
    // THEN
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
    assert.ok(replayed.rolls.recorded > 0, 'the scenario rolled dice');
  });

  it('every d20 that was rolled shows up in the die log', () => {
    // GIVEN
    const { setup, run } = scenario();
    const r = runner(createEncounter(setup));
    // WHEN
    const commands = run(r);
    const naturals = evs(r.log, 'AttackResolved').map(a => a.natural);
    // THEN
    assert.equal(commands.length >= 12, true);
    for (const n of naturals) assert.ok(r.state.rngLog.includes(n), `natural ${n} is in the die log`);
  });

  it('execute never mutates the state it was given', () => {
    // GIVEN
    const setup = setupOf([
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [strike('pw-strike2', 6)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ]);
    const r = runner(createEncounter(setup));
    r.start();
    const before = r.state;
    const snapshot = JSON.stringify(before);
    // WHEN
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-strike2', targetIds: ['orc'] });
    // THEN
    assert.equal(JSON.stringify(before), snapshot);
    assert.notEqual(r.state, before);
  });

  it('events carry increasing sequence numbers and one command id each', () => {
    // GIVEN
    const setup = setupOf([
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [strike('pw-strike3', 6)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ]);
    const r = runner(createEncounter(setup));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-strike3', targetIds: ['orc'] });
    // THEN
    const cmdIds = [...new Set(events.map(e => e.cmd))];
    assert.equal(cmdIds.length, 1, 'one command id for the whole command');
    for (let i = 1; i < r.log.length; i++) assert.ok(r.log[i].seq > r.log[i - 1].seq, 'sequence numbers increase');
  });

  it('two identical runs produce identical effect ids', () => {
    // GIVEN
    const build = () => {
      const setup = setupOf([
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [strike('pw-strike4', 6)] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ]);
      const r = runner(createEncounter(setup));
      r.start();
      return r;
    };
    // WHEN
    const a = build();
    a.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    const b = build();
    const events = b.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    // THEN
    const idA = a.at('orc').conditions[0].id;
    const idB = b.at('orc').conditions[0].id;
    assert.equal(idA, idB);
    assert.match(idA, /^fx-/);
    assert.equal(ev(events, 'ConditionApplied').effectId, idB);
  });
});
