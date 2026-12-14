/**
 * 0.8.351 (F-MISC, Discord #feature-ideas Nov 4): the table's misc number — per roll on attack and damage
 * (`AttackOptions.miscAttack` / `miscDamage`), standing on a creature's defences (`SetMiscDefense`).
 * Run: node --import tsx --test packages/shared/tests/combat/f-misc-1105.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, mba, monster, pathTo, pc, power, runner, type Runner } from './harness.js';
import { createEncounter, replay, view, combatLogFromEvents, describeEvent } from '../../src/combat/index.js';
import type { Command, EncounterSetup, PowerDef } from '../../src/combat/types.js';
import { clampMisc, miscDefenseLine } from '../../src/combat/miscModifiers.js';

function strike(): PowerDef {
  return power({
    id: 'pw-strike', name: 'Test Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
  });
}

function setupOf(): EncounterSetup {
  return {
    battlefield: arena(),
    combatants: [
      pc('hero', { name: 'Borin', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [strike()] }),
      pc('ally', { name: 'Ash', pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, controller: 'player:u2', powers: [strike()] }),
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ],
    objects: [],
    options: {
      mode: 'delve', exploration: false,
      autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
      knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false,
    },
  };
}

function started(): Runner {
  const r = runner(createEncounter(setupOf()));
  r.do({ type: 'StartEncounter', actorId: 'host' });
  return r;
}

const attack = (r: Runner, options: Record<string, unknown> = {}): Command =>
  ({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'], options });

describe('F-MISC: the per-roll misc number on attack and damage', () => {
  it('miscAttack is a "by hand" term in the roll, and it turns a miss into a hit', () => {
    // +6 vs AC 17: a natural 10 is 16 — a miss; with "by hand +2" it is 18 — a hit.
    const r = started();
    r.d20(10);
    const events = r.do(attack(r, { miscAttack: 2 }));
    const res = ev(events, 'AttackResolved');
    assert.equal(res.total, 18);
    assert.equal(res.outcome, 'hit');
    assert.ok(res.terms.some(t => t.label === 'by hand' && t.value === 2), JSON.stringify(res.terms));
    const roll = evs(events, 'RollMade').find(x => x.kind === 'd20')!;
    assert.ok(roll.breakdown.some(t => t.label === 'by hand' && t.value === 2));
  });

  it('a negative miscAttack lowers the total', () => {
    const r = started();
    r.d20(12);
    const res = ev(r.do(attack(r, { miscAttack: -3 })), 'AttackResolved');
    assert.equal(res.total, 15);
    assert.equal(res.outcome, 'miss');
  });

  it('miscDamage adds to the hit\'s damage and is named with the flat bonuses', () => {
    const r = started();
    r.d20(15);
    const events = r.do(attack(r, { miscDamage: 3 }));
    assert.equal(ev(events, 'DamageApplied').amount, 8);
    const bonus = evs(events, 'RollMade').find(x => x.kind === 'damageBonus');
    assert.ok(bonus && bonus.breakdown.some(t => t.label === 'by hand' && t.value === 3), 'damageBonus names by hand');
  });

  it('miscDamage adds nothing on a miss, and a use without misc rolls as before', () => {
    const r = started();
    r.d20(2);
    const events = r.do(attack(r, { miscDamage: 4 }));
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(evs(events, 'DamageApplied').length, 0);
    const r2 = started();
    r2.d20(10);
    const plain = ev(r2.do(attack(r2)), 'AttackResolved');
    assert.equal(plain.total, 16);
    assert.ok(!plain.terms.some(t => t.label === 'by hand'));
  });

  it('the preview carries the term too (the Targets panel reads it before the roll)', () => {
    const r = started();
    const leg = r.check(attack(r, { miscAttack: 2 }));
    assert.ok(leg.legal);
    const p = leg.preview!.perTarget![0];
    assert.equal(p.attackBonus, 8);
    assert.ok(p.terms.some(t => t.label === 'by hand'));
  });

  it('the misc number is the use\'s alone: the next attack has none', () => {
    const r = started();
    r.d20(10);
    r.do(attack(r, { miscAttack: 5 }));
    r.do({ type: 'EndTurn', actorId: 'hero' });
    r.untilTurn('hero');
    r.d20(10);
    const res = evs(r.do(attack(r)), 'AttackResolved')[0];
    assert.equal(res.total, 16);
  });

  it('the party log row says "by hand +2"; the damage roll text names it', () => {
    // A card that rolls dice, so the row carries its damage roll text.
    const setup = setupOf();
    setup.combatants[0] = pc('hero', { name: 'Borin', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [mba(6, '1d8')] });
    const r = runner(createEncounter(setup));
    r.do({ type: 'StartEncounter', actorId: 'host' });
    r.d20(10).die(8, 4);
    const events = r.do(attack(r, { miscAttack: 2, miscDamage: 1 }));
    const drafts = combatLogFromEvents(r.state, events, { side: 'party' });
    const row = drafts.find(d => d.entry.kind === 'power')!.entry.targets![0];
    assert.equal(row.byHand, 'by hand +2');
    assert.equal(row.roll, '1d8 → [4] = 4, +1 by hand = 5');
    assert.equal(row.damage?.total, 5);
  });
});

describe('F-MISC: a charge carries the misc numbers to its attack', () => {
  it('Charge.options.miscAttack is a "by hand" term on the charge attack (with the +1 charge)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, powers: [mba(6, '1d8')] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ] }));
    r.start();
    r.d20(10).die(8, 3);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)), powerId: r.at('hero').powers[0].def.id, options: { miscAttack: 2, miscDamage: 2 } });
    const res = ev(events, 'AttackResolved');
    assert.ok(res.terms.some(t => t.label === 'charge'));
    assert.ok(res.terms.some(t => t.label === 'by hand' && t.value === 2), JSON.stringify(res.terms));
    assert.equal(res.total, 10 + 6 + 1 + 2);
    assert.equal(ev(events, 'DamageApplied').amount, 3 + 2);
  });
});

describe('F-MISC: the standing misc defense (SetMiscDefense)', () => {
  it('the DM\'s +2 AC is a "misc" term in the hit breakdown and raises the defence', () => {
    const r = started();
    r.do({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 2 } });
    assert.deepEqual(r.at('orc').miscDefense, { ac: 2 });
    r.d20(11); // 17 vs AC 19
    const res = ev(r.do(attack(r)), 'AttackResolved');
    assert.equal(res.defenseValue, 19);
    assert.equal(res.outcome, 'miss');
    assert.ok(res.defenseTerms.some(t => t.label === 'misc' && t.value === 2), JSON.stringify(res.defenseTerms));
  });

  it('only the defences named move; 0 clears one; the event says so', () => {
    const r = started();
    r.do({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 2, will: -1 } });
    const events = r.do({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 0 } });
    assert.deepEqual(r.at('orc').miscDefense, { will: -1 });
    const set = ev(events, 'MiscDefenseSet');
    assert.deepEqual(set.misc, { will: -1 });
    const line = describeEvent(r.state, events.find(e => e.body.type === 'MiscDefenseSet')!);
    assert.match(line!.text, /Misc defense by hand \(the DM\): Orc — Will −1/);
    r.do({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { will: 0 } });
    assert.equal(r.at('orc').miscDefense, undefined);
  });

  it('a seat sets its own hero\'s; it may not set another seat\'s hero or a monster', () => {
    const r = started();
    assert.ok(r.check({ type: 'SetMiscDefense', actorId: 'hero', targetId: 'hero', misc: { ref: 1 } }).legal);
    const other = r.check({ type: 'SetMiscDefense', actorId: 'hero', targetId: 'ally', misc: { ref: 1 } });
    assert.equal(other.legal, false);
    assert.match(other.reasons[0], /not yours/);
    assert.equal(r.check({ type: 'SetMiscDefense', actorId: 'hero', targetId: 'orc', misc: { ac: -2 } }).legal, false);
  });

  it('refuses a number out of range, a fraction and a key that is not a defence', () => {
    const r = started();
    assert.equal(r.check({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 21 } }).legal, false);
    assert.equal(r.check({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 1.5 } }).legal, false);
    assert.equal(r.check({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { speed: 2 } as never }).legal, false);
    assert.equal(r.check({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: {} }).legal, false);
  });

  it('costs no action and is not refused while a window is open', () => {
    const r = started();
    const before = structuredClone(r.at('hero').actions);
    r.do({ type: 'SetMiscDefense', actorId: 'hero', targetId: 'hero', misc: { fort: 2 } });
    assert.deepEqual(r.at('hero').actions, before);
  });

  it('the hero card reads it: view publishes miscDefense and the effective defence includes it (own side)', () => {
    const r = started();
    r.do({ type: 'SetMiscDefense', actorId: 'hero', targetId: 'hero', misc: { fort: 2 } });
    const v = view(r.state, 'u1');
    const me = v.combatants.find(c => c.id === 'hero')!;
    assert.deepEqual(me.miscDefense, { fort: 2 });
    assert.equal(me.effectiveDefenses!.fort, r.at('hero').defenses.fort + 2);
    assert.ok(me.defenseTerms!.fort.some(t => t.label === 'misc' && t.value === 2));
    const orc = v.combatants.find(c => c.id === 'orc')!;
    assert.equal(orc.miscDefense, undefined);
  });
});

describe('F-MISC: replays', () => {
  it('a record with per-roll misc and a standing misc defense replays bit for bit', () => {
    const setup = setupOf();
    const r = runner(createEncounter(setup));
    const cmds: Command[] = [];
    const push = (c: Command): void => { cmds.push(c); r.do(c); };
    push({ type: 'StartEncounter', actorId: 'host' });
    push({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 1 } });
    r.d20(12);
    push(attack(r, { miscAttack: 2, miscDamage: 3 }));
    push({ type: 'EndTurn', actorId: 'hero' });
    const replayed = replay(setup, cmds, r.state.rngLog);
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
    assert.equal(r.at('orc').hp, 80 - 8);
  });
});

describe('F-MISC: helpers', () => {
  it('clampMisc keeps whole numbers within ±20; miscDefenseLine reads the card line', () => {
    assert.equal(clampMisc(25), 20);
    assert.equal(clampMisc(-2.7), -2);
    assert.equal(clampMisc('3'), 3);
    assert.equal(clampMisc('x'), 0);
    assert.equal(miscDefenseLine({ ac: 2, will: -1, fort: 0 }), 'AC +2, Will −1');
    assert.equal(miscDefenseLine({}), '');
  });
});
