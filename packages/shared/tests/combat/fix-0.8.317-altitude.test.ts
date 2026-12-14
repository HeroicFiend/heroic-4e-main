/**
 * 0.8.317 (round 2) — a minimal altitude model (engine/altitude.ts).
 *
 * The board was flat: fly, hover and levitate were permissions, "move 4 squares vertically" was reported (0.8.307),
 * and a flyer hung at the same height as everyone. Now a creature carries `altitude` (squares above the ground), and
 * its height (`pos.elev + altitude`) is what adjacency, melee reach, opportunity reach, distance and an area's reach
 * measure. It rises and dives with `ChangeAltitude` (a flyer, out of its fly speed) or a printed vertical move (`rise`
 * — Levitation, Levitate, Boots of Levitation), never through a room's ceiling; with nothing holding it up it falls
 * at the end of its turn (1d10 per 2 squares, prone) unless the card printed a soft landing.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-altitude.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, key, mba, monster, monsterAttack, pc, power, rba, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey, Command, RoomDef } from '../../src/combat/types.js';

/** A 12x12 arena; `room` puts every floor cell in one room with that ceiling. */
function table(opts: { ceiling?: number; heroFly?: number; extra?: Parameters<typeof arena>[2] } = {}): Runner {
  const bf = arena(12, 12, opts.extra ?? {});
  if (opts.ceiling != null) {
    const cells: string[] = [];
    for (let y = 1; y < 11; y++) for (let x = 1; x < 11; x++) cells.push(key(x, y));
    bf.rooms = [{ id: 'room-1', cells, status: 'alerted', members: [], ceiling: opts.ceiling } as RoomDef];
  }
  const r = runner(encounter({ battlefield: bf, combatants: [
    pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [mba(8), rba(8)], ...(opts.heroFly ? { speeds: { fly: opts.heroFly } } : {}) }),
    monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [monsterAttack('Slam', 10, 'ac', '6', { id: 'slam', basic: 'melee' })] }),
  ] }));
  r.start();
  return r;
}
const up = (r: Runner, id: string): number => r.at(id).altitude ?? 0;

describe('0.8.317 (round 2) — flying up and down', () => {
  it('a flyer climbs 2 squares as a move action; the orc beside it can no longer reach it, nor it the orc', () => {
    const r = table({ heroFly: 6 });
    r.d20(1); // the orc's opportunity attack as the hero climbs away from it misses
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 2 } as Command);
    assert.equal(up(r, 'hero'), 2);
    assert.equal(r.at('hero').actions.move, 0, 'paid with the move action');
    const swing = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(swing.legal, false, 'a reach-1 swing cannot reach 2 squares down');
    const shot = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[1].def.id, targetIds: ['orc'] });
    assert.equal(shot.legal, true, shot.reasons.join('; '));
    r.endTurn();
    const back = r.check({ type: 'Attack', actorId: 'orc', powerId: 'slam', targetIds: ['hero'] });
    assert.equal(back.legal, false, 'and the orc cannot reach it either');
  });

  it('climbing out of an adjacent enemy\'s reach provokes, like any step away', () => {
    const r = table({ heroFly: 6 });
    r.d20(1);
    const events = r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 2 } as Command);
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'orc'));
  });

  it('a creature with no fly speed cannot climb', () => {
    const r = table();
    const leg = r.check({ type: 'ChangeAltitude', actorId: 'hero', altitude: 1 } as Command);
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' | '), /no fly speed/);
  });

  it('the ceiling stops it: a Medium creature rises to ceiling − 1', () => {
    const r = table({ heroFly: 6, ceiling: 4 });
    const leg = r.check({ type: 'ChangeAltitude', actorId: 'hero', altitude: 4 } as Command);
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' | '), /can rise 3 squares here at most/);
    assert.equal(r.check({ type: 'ChangeAltitude', actorId: 'hero', altitude: 3 } as Command).legal, true);
  });

  it('aloft, a creature cannot walk on air unless it can fly', () => {
    const r = table();
    r.state.combatants.hero.altitude = 2;
    r.state.combatants.hero.conditions.push({ id: 'h1', kind: 'hover', sourceId: 'hero', duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true });
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [cell(3, 4)], mode: 'walk' });
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' | '), /cannot walk on air/);
    assert.equal(r.check({ type: 'ChangeAltitude', actorId: 'hero', altitude: 0 } as Command).legal, true, 'it may come down');
  });

  it('a burst on the ground does not reach a creature 3 squares above it', () => {
    const burst = power({ id: 'pw-burst', name: 'Stomp', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'ref', bonus: 5, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }] });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0 }),
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 20, powers: [burst] }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 3;
    const leg = r.check({ type: 'Attack', actorId: 'orc', powerId: 'pw-burst' });
    assert.deepEqual(leg.preview?.legalTargets ?? [], []);
    r.state.combatants.hero.altitude = 1;
    assert.deepEqual(r.check({ type: 'Attack', actorId: 'orc', powerId: 'pw-burst' }).preview?.legalTargets ?? [], ['hero']);
  });
});

describe('0.8.317 (round 2) — what brings it down', () => {
  it('a granted flight that ends at the end of the turn drops it: 1d10 per 2 squares, prone', () => {
    const r = table();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'flying', duration: 'thisTurn', data: { value: 6 } } });
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 4 } as Command);
    assert.equal(up(r, 'hero'), 4);
    r.die(10, 3, 4);
    const events = r.endTurn();
    const fell = ev(events, 'Fell');
    assert.equal(fell.squares, 4);
    assert.equal(fell.damage, 7);
    assert.equal(up(r, 'hero'), 0);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'prone'));
  });

  it('a printed soft landing brings it down unhurt when the levitation ends', () => {
    const r = table();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'rise', squares: 3, hover: 'thisTurn', softLanding: true } as never });
    assert.equal(up(r, 'hero'), 3);
    const events = r.endTurn();
    assert.equal(evs(events, 'Fell').length, 0);
    assert.equal(up(r, 'hero'), 0);
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'prone'));
  });

  it('knocked prone in the air, a creature that cannot hover falls', () => {
    const r = table({ heroFly: 6 });
    r.d20(1);
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 2 } as Command);
    r.die(10, 5);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    assert.equal(ev(events, 'Fell').squares, 2);
    assert.equal(up(r, 'hero'), 0);
  });

  it('a creature aloft passes over a pit instead of falling into it', () => {
    const r = table({ extra: { fallDepth: { [key(2, 3)]: 4 } } });
    r.state.combatants.hero.altitude = 2;
    r.state.combatants.hero.conditions.push({ id: 'h1', kind: 'hover', sourceId: 'hero', duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true });
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 1 }, sourceId: 'orc' });
    assert.equal(evs(events, 'Fell').length, 0);
    assert.equal(up(r, 'hero'), 2);
  });
});

describe('0.8.317 (round 2) — the printed vertical move', () => {
  const AB = { str: 10, con: 12, dex: 14, int: 20, wis: 12, cha: 10 } as Record<AbilityKey, number>;
  const card = (over: Partial<PcPowerInput> & { name: string }): PcPowerInput => ({
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: 'encounter', usageRaw: null,
    actionType: 'Move', attackType: 'Personal', rangeLine: null, keywords: [], className: 'Drow', level: 1,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
    specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
    secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null, ...over,
  });

  it('Levitation (drow) compiles to a rise with its hover, its limit and its soft landing', () => {
    const out = parseEffectText('You can fly up to 4 squares vertically and 1 square horizontally, and hover there until the end of your next turn. You have an altitude limit of 4, but if some effect causes you to exceed this limit, you immediately descend to 4 squares above the ground after resolving the effect. When this flight ends, you descend to the ground, taking no falling damage.', { actorName: 'Hero' } as never);
    assert.deepEqual(out.effects, [{ kind: 'rise', squares: 4, direction: 'up', optional: true, who: 'self', hover: 'eont', limit: 4, softLanding: true }]);
  });

  it('used in a room 4 squares high, the drow rises to 3, hovers until the end of its next turn and floats down', () => {
    const levitation = compilePcPower(card({
      name: 'Levitation',
      effectLine: 'You can fly up to 4 squares vertically and 1 square horizontally, and hover there until the end of your next turn. You have an altitude limit of 4, but if some effect causes you to exceed this limit, you immediately descend to 4 squares above the ground after resolving the effect. When this flight ends, you descend to the ground, taking no falling damage.',
    }), { level: 1, abilities: AB }).def;
    const r = runner(encounter({ battlefield: (() => { const bf = arena(12, 12); const cells: string[] = []; for (let y = 1; y < 11; y++) for (let x = 1; x < 11; x++) cells.push(key(x, y)); bf.rooms = [{ id: 'room-1', cells, status: 'alerted', members: [], ceiling: 4 } as RoomDef]; return bf; })(), combatants: [
      pc('drow', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [levitation] }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'drow', powerId: levitation.id });
    assert.equal(up(r, 'drow'), 3, 'the ceiling (4) keeps a Medium creature to 3');
    r.endTurn();
    assert.equal(up(r, 'drow'), 3, 'still hovering through the orc\'s turn');
    r.untilTurn('drow');
    const events = r.endTurn();
    assert.equal(up(r, 'drow'), 0, 'down at the end of its next turn');
    assert.equal(evs(events, 'Fell').length, 0, 'unhurt');
  });
});
