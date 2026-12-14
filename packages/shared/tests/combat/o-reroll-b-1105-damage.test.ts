/**
 * 0.8.351 (lane O-REROLL-B) — rerolls of a hit's damage DICE (`engine/damageReroll.ts`): the partial rerolls (one die,
 * the low dice, the dice showing 1 or 2), the critical hit's extra dice and the area attack's shared roll (decision 24),
 * Damage Gambit's price, and an ally's damage roll (Favored Fortune).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-b-1105-damage.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, ev, evs, greataxe, monster, noEv, pc, power, runner } from './harness.js';
import { createEncounter, replay } from '../../src/combat/index.js';
import { damageReroll, dealt, swing, table } from './o-reroll-b-1105-fixtures.js';
import { brainTakesDiceReroll, diceToReroll, type DamageDie } from '../../src/combat/engine/damageReroll.js';
import type { Command, Effect, EncounterEvent, EncounterSetup, PowerDef, TriggerDef } from '../../src/combat/types.js';

type Spec = Extract<Effect, { kind: 'rerollDamage' }>;

const fired = (events: EncounterEvent[], label: string): boolean => evs(events, 'TriggerFired').some(t => t.label === label);

describe('O-REROLL-B — which dice a partial reroll rolls again', () => {
  const d = (v: number, sides = 6): DamageDie => ({ v, sides, part: 'base' });
  it('"one" takes the die that gains most on average; "each" the dice under their average; "atMost" the low ones', () => {
    assert.deepEqual(diceToReroll({ kind: 'rerollDamage', keep: 'second', dice: 'one' }, [d(5), d(2, 8), d(1)]), [1], 'a 2 on a d8 gains 2.5, a 1 on a d6 gains 2.5 — the first wins a tie');
    assert.deepEqual(diceToReroll({ kind: 'rerollDamage', keep: 'second', dice: 'one' }, [d(5), d(1, 8), d(1)]), [1], 'a 1 on a d8 gains 3.5');
    assert.deepEqual(diceToReroll({ kind: 'rerollDamage', keep: 'second', dice: 'each' }, [d(5), d(3), d(1)]), [1, 2]);
    assert.deepEqual(diceToReroll({ kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2 }, [d(5), d(2), d(1)]), [1, 2]);
  });
  it('the brain: a "keep the second" one-die reroll only when that die is under its average; dice showing 1 or 2 always', () => {
    const one: Spec = { kind: 'rerollDamage', keep: 'second', dice: 'one' };
    assert.equal(brainTakesDiceReroll(one, [d(4), d(5)]), false, 'every die is above 3.5');
    assert.equal(brainTakesDiceReroll(one, [d(2), d(5)]), true);
    assert.equal(brainTakesDiceReroll({ kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2 }, [d(3), d(5)]), false, 'no die shows 1 or 2');
    assert.equal(brainTakesDiceReroll({ kind: 'rerollDamage', keep: 'second', dice: 'atMost', atMost: 2 }, [d(2), d(5)]), true);
  });
});

describe('O-REROLL-B — a partial reroll in the attacker\'s hit window', () => {
  it('Luckbender Gloves\' shape: the seat is offered "one die"; the 1 is rolled again and the second result kept', () => {
    const r = table({ seats: true, hero: { triggers: [damageReroll('Luckbender Gloves', { keep: 'second', dice: 'one' })] } });
    r.d20(15).die(6, 1, 5);
    const events = swing(r);
    const dec = ev(events, 'DecisionOpened').decision;
    assert.equal(dec.kind, 'attackHit');
    assert.deepEqual(dec.options[0].answer, { rerollDamage: 'second', rerollDice: 'one' });
    noEv(events, 'DamageApplied');
    r.die(6, 3);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: 'Luckbender Gloves' });
    assert.equal(dealt(after), 3 + 5 + 4, 'the 1 became a 3; the 5 stands');
    assert.ok(evs(after, 'Note').some(n => /one die rerolled 1 → 3/.test(n.text)));
  });

  it('not offered when every die is at or above its average (a "keep the second" reroll could only cost)', () => {
    const r = table({ seats: true, hero: { triggers: [damageReroll('Luckbender Gloves', { keep: 'second', dice: 'one' })] } });
    r.d20(15).die(6, 4, 6);
    const events = swing(r);
    noEv(events, 'DecisionOpened');
    assert.equal(dealt(events), 14);
  });

  it('Brutal Arrows\' shape: every die showing 1 or 2 is rolled again until it shows more, unasked (no action)', () => {
    const r = table({ hero: { triggers: [damageReroll('Brutal Arrows', { keep: 'second', dice: 'atMost', atMost: 2, until: true }, { actionCost: 'none', auto: true })] } });
    r.d20(15).die(6, 2, 1, 1, 6, 5);
    const events = swing(r);
    assert.equal(dealt(events), 6 + 5 + 4, 'the 2 became 1, then 6; the 1 became 5');
    assert.ok(fired(events, 'Brutal Arrows'));
  });

  it('Silver Exorcism\'s shape: rolled once — a die that shows 1 again stands', () => {
    const r = table({ hero: { triggers: [damageReroll('Silver Exorcism', { keep: 'second', dice: 'atMost', atMost: 2 }, { actionCost: 'none', auto: true })] } });
    r.d20(15).die(6, 2, 6, 1);
    assert.equal(dealt(swing(r)), 1 + 6 + 4);
  });

  it('a whole reroll and a standing "dice showing 1 or 2" rule both apply, the whole roll first', () => {
    const r = table({ hero: { controller: 'brain', triggers: [damageReroll('Demonic Bargain', { keep: 'second' }), damageReroll('Silver Exorcism', { keep: 'second', dice: 'atMost', atMost: 2 }, { actionCost: 'none', auto: true })] } });
    r.d20(15).die(6, 1, 2, 1, 5, 4);
    const events = swing(r);
    // 1 + 2 is under 7 — the whole roll is rerolled: 1 and 5; then the 1 is rolled again: 4.
    assert.equal(dealt(events), 4 + 5 + 4);
  });
});

describe('O-REROLL-B — decision 24: a critical hit rerolls only its extra critical dice', () => {
  const axe = (): PowerDef => power({ name: 'Axe Swing', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 4, type: [] } }] });
  it('a high-crit greataxe: the maximized d12 stands, the extra d12 is rolled again ("either result" keeps the better)', () => {
    const r = table({ hero: { weapon: greataxe, powers: [axe()], triggers: [damageReroll('Rageblood Armor', { keep: 'higher' })] } });
    r.d20(20).die(12, 2, 9);
    const events = swing(r);
    assert.ok(fired(events, 'Rageblood Armor'));
    assert.equal(dealt(events), 12 + 9 + 4, 'max 12 + the extra die 2 → 9 + 4');
  });
  it('a crit with no extra dice has nothing to reroll — not offered', () => {
    const r = table({ seats: true, hero: { triggers: [damageReroll('Rageblood Armor', { keep: 'higher' })] } });
    r.d20(20);
    const events = swing(r);
    noEv(events, 'DecisionOpened');
    assert.equal(dealt(events), 16, '2d6 maximized + 4');
  });
  it('one die of a crit: the extra die is the only candidate', () => {
    const r = table({ hero: { weapon: greataxe, powers: [axe()], controller: 'brain', triggers: [damageReroll('Luckbender Gloves', { keep: 'second', dice: 'one' })] } });
    r.d20(20).die(12, 3, 10);
    assert.equal(dealt(swing(r)), 12 + 10 + 4);
  });
});

describe('O-REROLL-B — decision 24: an area attack\'s shared roll is rerolled once, for every target', () => {
  const burst = (): PowerDef => power({ name: 'Thunder Burst', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'fort', bonus: 9, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '1d10+4', type: [] } }] });
  it('the reroll is made in the first target\'s window; the second target takes the new number and offers none', () => {
    const r = table({ orcs: 2, hero: { powers: [burst()], controller: 'brain', triggers: [damageReroll('Demonic Bargain', { keep: 'second' })] } });
    r.d20(15, 15).die(10, 2, 8);
    const events = swing(r, 'hero', ['orc', 'orc2']);
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Demonic Bargain').length, 1, 'once for the area');
    assert.equal(dealt(events, 'orc'), 12);
    assert.equal(dealt(events, 'orc2'), 12, 'the shared roll, rerolled');
    assert.ok(evs(events, 'Note').some(n => /for every target of the area/.test(n.text)));
  });
});

describe('O-REROLL-B — Damage Gambit\'s price', () => {
  const gambit = (): TriggerDef => damageReroll('Damage Gambit', { keep: 'second', gambit: { ability: 'cha', type: 'psychic' } });
  it('a higher new roll deals the Charisma modifier more', () => {
    const r = table({ seats: true, hero: { triggers: [gambit()] } });
    r.d20(15).die(6, 1, 2);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    r.die(6, 5, 6);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: 'Damage Gambit' });
    assert.equal(dealt(after), 5 + 6 + 4 + 3, '+3 (Cha 16)');
  });
  it('a lower new roll: the user takes the Charisma modifier in psychic damage', () => {
    const r = table({ seats: true, hero: { triggers: [gambit()] } });
    r.d20(15).die(6, 3, 3);
    const dec = ev(swing(r), 'DecisionOpened').decision;
    r.die(6, 1, 2);
    const hp = r.at('hero').hp;
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: dec.id, powerId: 'Damage Gambit' });
    assert.equal(dealt(after), 1 + 2 + 4);
    assert.equal(r.at('hero').hp, hp - 3);
  });
});

describe('O-REROLL-B — replay: partial, crit and area rerolls consume the rng stream in the same order', () => {
  it("a record with a one-die reroll of a crit's extra die replays bit for bit", () => {
    const axe = power({ name: 'Axe Swing', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 7, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, flat: 4, type: [] } }] });
    const burst = power({ name: 'Thunder Burst', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'fort', bonus: 9, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '1d10+4', type: [] } }] });
    const setup: EncounterSetup = {
      seed: 7, battlefield: arena(),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', weapon: greataxe, powers: [axe, burst], triggers: [damageReroll('Luckbender Gloves', { keep: 'second', dice: 'one' }), damageReroll('Rageblood Armor', { keep: 'higher' })] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        monster('orc2', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ],
      objects: [],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
    };
    const r = runner(createEncounter(setup));
    const cmds: Command[] = [];
    const push = (c: Command): void => { cmds.push(c); r.do(c); };
    push({ type: 'StartEncounter', actorId: 'host' });
    r.d20(20).die(12, 3);
    push({ type: 'Attack', actorId: 'hero', powerId: axe.id, targetIds: ['orc'] });
    assert.ok(r.state.pendingDecisions.every(d => d.kind === 'attackHit'));
    r.die(12, 11);
    const luck = r.state.pendingDecisions.find(d => d.kind === 'attackHit' && d.options.some(o => o.label === 'Luckbender Gloves'))!;
    push({ type: 'React', actorId: 'hero', decisionId: luck.id, powerId: 'Luckbender Gloves' });
    for (const d of [...r.state.pendingDecisions]) push({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    push({ type: 'EndTurn', actorId: 'hero' });
    const replayed = replay(setup, cmds, r.state.rngLog);
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
    assert.equal(dealt(r.log), 12 + 11 + 4, 'max d12 + the extra crit die 3 → 11 + 4');
  });
});
