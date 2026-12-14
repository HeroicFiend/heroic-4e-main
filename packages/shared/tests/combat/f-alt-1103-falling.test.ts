/**
 * 0.8.348 (F-ALT) — falling out of the air, by the Rules Compendium (glossary text fetched from prod, Nov 3):
 *
 *  - Falling (RC p.209): 1d10 per 10 feet (2 squares), at most 50d10; prone on landing "unless it somehow takes no
 *    damage from the fall". Flying Creatures: a creature that falls WHILE FLYING subtracts its fly speed from the fall
 *    ("if the difference is 0 or less, the creature lands without taking damage … and is not prone").
 *  - Flying (RC p.210): knocked prone or unconscious while flying, it falls (hover does not help); "a flying creature
 *    falls the instant it is stunned, unless it can hover"; "A flying creature does not need to take any particular
 *    action to remain aloft" (the 2008 keep-moving rule is gone); Altitude Limit: above it at the end of its turn, it
 *    falls.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/f-alt-1103-falling.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Command, Speeds } from '../../src/combat/types.js';

function sky(speeds: Speeds, over: { maxHp?: number } = {}): Runner {
  const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
    pc('bird', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: over.maxHp ?? 300, speeds, powers: [mba(5)] }),
    monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  return r;
}
const alt = (r: Runner, id: string): number => r.at(id).altitude ?? 0;
const prone = (r: Runner, id: string): boolean => r.at(id).conditions.some(c => c.kind === 'prone');
const knock = (r: Runner, kind: 'knockProne' | 'stunned' | 'unconscious'): ReturnType<Runner['do']> =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'bird', effect: kind === 'knockProne' ? { kind: 'knockProne' } : { kind: 'condition', condition: kind, duration: 'saveEnds' } } as Command);

describe('F-ALT falling — the fly speed slows a fall (RC p.209, Flying Creatures)', () => {
  it('knocked prone 4 squares up with fly 6: it lands unhurt and is NOT prone (the red dragon example)', () => {
    const r = sky({ fly: 6 });
    r.state.combatants.bird.altitude = 4;
    const events = knock(r, 'knockProne');
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird');
    assert.ok(fell, 'it falls');
    assert.equal(fell!.squares, 4);
    assert.equal(fell!.damage, 0);
    assert.equal(alt(r, 'bird'), 0);
    assert.equal(prone(r, 'bird'), false, 'no damage from the fall, so not prone (RC: "isn\'t actually prone until it lands and takes falling damage")');
  });

  it('knocked prone 8 squares up with fly 2: it counts 6 squares — 3d10, and prone', () => {
    const r = sky({ fly: 2 });
    r.state.combatants.bird.altitude = 8;
    r.die(10, 4, 5, 6);
    const events = knock(r, 'knockProne');
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.squares, 8);
    assert.equal(fell.damage, 15);
    assert.ok(prone(r, 'bird'));
    assert.equal(r.at('bird').hp, 300 - 15);
  });

  it('a hoverer knocked prone still falls (hover holds it up only when stunned)', () => {
    const r = sky({ fly: 1, hover: true });
    r.state.combatants.bird.altitude = 5;
    r.die(10, 3, 3);
    const events = knock(r, 'knockProne');
    assert.equal(evs(events, 'Fell').filter(f => f.combatantId === 'bird').length, 1);
    assert.equal(alt(r, 'bird'), 0);
    assert.ok(prone(r, 'bird'), '5 − 1 = 4 squares counted: 2d10, prone');
  });
});

describe('F-ALT falling — stunned, unconscious: the whole way down', () => {
  it('stunned without hover: it falls the instant it is stunned, the fly speed no help — 2d10 for 4 squares, prone', () => {
    const r = sky({ fly: 8 });
    r.state.combatants.bird.altitude = 4;
    r.die(10, 2, 2);
    const events = knock(r, 'stunned');
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.damage, 4);
    assert.ok(prone(r, 'bird'));
  });

  it('stunned with hover: it stays up', () => {
    const r = sky({ fly: 8, hover: true });
    r.state.combatants.bird.altitude = 4;
    const events = knock(r, 'stunned');
    assert.equal(evs(events, 'Fell').length, 0);
    assert.equal(alt(r, 'bird'), 4);
  });

  it('knocked unconscious with hover: it falls anyway', () => {
    const r = sky({ fly: 8, hover: true });
    r.state.combatants.bird.altitude = 2;
    r.die(10, 7);
    const events = knock(r, 'unconscious');
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'bird')?.damage, 7);
    assert.equal(alt(r, 'bird'), 0);
  });

  // 0.8.351 (O-FLIGHT): past 100 squares a fall is a high-altitude fall (100 squares a turn — o-flight-1105-falls);
  // 100 squares stunned (no wings) is the most a single drop rolls: 50d10.
  it('a 100-square fall rolls 50d10 (the cap)', () => {
    const r = sky({ fly: 1 });
    r.state.combatants.bird.altitude = 100;
    r.die(10, ...Array(60).fill(1));
    const events = knock(r, 'stunned');
    const roll = evs(events, 'RollMade').find(x => x.label === 'falling damage');
    assert.equal(roll?.expr, '50d10');
  });
});

describe('F-ALT — staying up (RC p.210, Remaining in the Air) and the altitude limit (MM2 p.216)', () => {
  it('a flier that cannot hover and does not move all turn stays up', () => {
    const r = sky({ fly: 6 });
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 3 } as Command);
    r.untilTurn('orc');
    r.untilTurn('bird');
    const end = r.endTurn();
    assert.equal(evs(end, 'Fell').length, 0);
    assert.equal(alt(r, 'bird'), 3);
  });

  it('above its altitude limit at the end of its turn it crashes — its fly speed slows the fall', () => {
    const r = sky({ fly: 2, altitudeLimit: 2 });
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 2 } as Command);
    assert.equal(r.check({ type: 'ChangeAltitude', actorId: 'bird', altitude: 4 } as Command).legal, true, 'the limit does not stop the climb');
    r.state.combatants.bird.altitude = 6;
    r.die(10, 9, 9);
    const end = r.endTurn();
    const fell = evs(end, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.squares, 6);
    assert.equal(fell.damage, 18, '6 − fly 2 = 4 squares: 2d10');
    assert.equal(alt(r, 'bird'), 0);
  });

  it('at its altitude limit it stays up', () => {
    const r = sky({ fly: 6, altitudeLimit: 2 });
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 2 } as Command);
    const end = r.endTurn();
    assert.equal(evs(end, 'Fell').length, 0);
    assert.equal(alt(r, 'bird'), 2);
  });
});

describe('F-ALT — a levitation is not flight', () => {
  it('a creature held up by a hover with no fly speed (Levitate) knocked prone stays up, as before', () => {
    const r = sky({});
    r.state.combatants.bird.altitude = 4;
    r.state.combatants.bird.conditions.push({ id: 'h1', kind: 'hover', sourceId: 'bird', duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true });
    const events = knock(r, 'knockProne');
    assert.equal(evs(events, 'Fell').length, 0);
    assert.equal(alt(r, 'bird'), 4);
  });
});
