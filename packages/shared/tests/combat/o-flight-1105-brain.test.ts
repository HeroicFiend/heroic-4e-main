/**
 * 0.8.351 (O-FLIGHT, plan decision 9) — brutes, soldiers and dragons with a fly speed use it (proving/brainFlight.ts):
 *
 *  - any melee flier flies AND climbs into reach of a hero up in the air (`flyIntoReach`);
 *  - a bloodied flier rises out of the walkers' reach after its attack; a breather (a recharge close blast) hovers over
 *    the fight low enough for its blast to reach the floor (`riseFromMelee`), and breathes from there;
 *  - a Flyby Attack card (Blood Hawk, Adult Green Dragon — prod stat blocks in fixtures/) is a move–attack–move: the
 *    inner attack on an enemy in reach, then the card's own flight, aimed up and away (`AttackOptions.flight`).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-flight-1105-brain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { arena, encounter, evs, key, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { nextCommand } from '../../src/proving/brain.js';
import { breathSize, flybyShape } from '../../src/proving/brainFlight.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import type { Command, MonsterSetup, RoomDef } from '../../src/combat/types.js';

function room(ceiling: number) {
  const bf = arena(16, 16);
  const cells: string[] = [];
  for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) cells.push(key(x, y));
  bf.rooms = [{ id: 'room-1', cells, status: 'alerted', members: [], ceiling } as RoomDef];
  return bf;
}
const claw = monsterAttack('Claw', 12, 'ac', '1d8+4', { id: 'claw', basic: 'melee' });
const breath = monsterAttack('Breath Weapon', 12, 'ref', '2d6+4', { id: 'breath', area: { kind: 'closeBlast', size: 5 }, usage: { kind: 'recharge', value: 5 }, targets: { count: 'each', filter: 'enemy' } });

function duel(mon: Partial<MonsterSetup>, opts: { ceiling?: number; heroAt?: { x: number; y: number }; heroReach?: number } = {}): Runner {
  const r = runner(encounter({ battlefield: opts.ceiling != null ? room(opts.ceiling) : arena(16, 16), combatants: [
    monster('flier', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [claw], speeds: { fly: 6 }, ...mon }),
    pc('hero', { pos: { x: (opts.heroAt ?? { x: 6, y: 5 }).x, y: (opts.heroAt ?? { x: 6, y: 5 }).y, elev: 0 }, initiativeBonus: 1, maxHp: 200, reach: opts.heroReach ?? 1 }),
  ] }));
  r.start();
  return r;
}
const step = (r: Runner) => nextCommand(r.state, 'flier', mulberry32(7));

describe('O-FLIGHT brain — a melee flier flies and climbs into reach', () => {
  it('a brute with fly 6, the hero hovering 3 up four squares off: one flight across and up, then the claw', () => {
    const r = duel({ role: 'brute' }, { heroAt: { x: 9, y: 5 } });
    r.state.combatants.hero.altitude = 3;
    const first = step(r);
    assert.equal(first?.command.type, 'Move', JSON.stringify(first));
    const mv = first!.command as Extract<Command, { type: 'Move' }>;
    assert.equal(mv.mode, 'fly');
    assert.ok(mv.altitude != null && mv.altitude >= 2, `climbs to within reach: ${JSON.stringify(mv)}`);
    r.do(mv);
    const second = step(r);
    assert.equal(second?.command.type, 'Attack', JSON.stringify(second));
    assert.equal(r.check(second!.command).legal, true);
  });
});

describe('O-FLIGHT brain — rising from melee, and the breather\'s hover', () => {
  it('a bloodied soldier flier, its standard spent, climbs out of the fighter\'s reach', () => {
    const r = duel({ role: 'soldier' });
    r.state.combatants.flier.hp = 30;
    r.state.combatants.flier.actions.standard = 0;
    const s = step(r);
    assert.equal(s?.command.type, 'ChangeAltitude', JSON.stringify(s));
    assert.equal((s!.command as Extract<Command, { type: 'ChangeAltitude' }>).altitude, 2);
  });

  it('an unhurt soldier flier stays in the fight', () => {
    const r = duel({ role: 'soldier' });
    r.state.combatants.flier.actions.standard = 0;
    assert.notEqual(step(r)?.command.type, 'ChangeAltitude');
  });

  it('a dragon (a recharge close blast 5) hovers out of reach after it attacks — at most 4 up, so the blast reaches the floor', () => {
    assert.equal(breathSize({ powers: [{ def: breath, expended: false }] } as never), 5);
    const r = duel({ role: 'soldier', powers: [claw, breath] }, { ceiling: 12 });
    r.state.combatants.flier.actions.standard = 0;
    const s = step(r);
    assert.equal(s?.command.type, 'ChangeAltitude', JSON.stringify(s));
    assert.equal((s!.command as Extract<Command, { type: 'ChangeAltitude' }>).altitude, 2);
    const far = duel({ role: 'soldier', powers: [claw, breath] }, { ceiling: 12, heroReach: 4 });
    far.state.combatants.flier.actions.standard = 0;
    assert.notEqual(step(far)?.command.type, 'ChangeAltitude', 'a reach-4 walker: out of reach would be 6 up, past the blast');
  });

  it('hovering 2 up with the breath recharged, it breathes on the hero below', () => {
    const r = duel({ role: 'soldier', powers: [claw, breath] }, { heroAt: { x: 7, y: 5 } });
    r.state.combatants.flier.altitude = 2;
    let hit = false;
    for (let i = 0; i < 3 && !hit; i++) {
      const s = step(r);
      assert.ok(s, 'it acts');
      if (i === 0) assert.match(s!.rationale, /Breath Weapon/, s!.rationale);
      r.d20(15);
      const events = r.do(s!.command);
      hit = evs(events, 'AttackResolved').some(a => a.targetId === 'hero' && a.powerId === 'breath');
    }
    assert.ok(hit, 'the blast from the air reached the hero on the floor');
  });
});

function fixtureMonster(slug: string, over: Partial<MonsterSetup>): MonsterSetup {
  const html = readFileSync(new URL(`./fixtures/${slug}.html`, import.meta.url), 'utf8');
  const m = parseCompendiumMonster({ id: slug, name: slug, level: null, fields: {}, description: html })!;
  return { ...monsterSetupFrom(m, { id: 'flier', pos: { x: 5, y: 5, elev: 0 } }), initiativeBonus: 20, ...over } as MonsterSetup;
}

describe('O-FLIGHT brain — Flyby Attack: move, attack, move', () => {
  it('the prod stat blocks read as flyby cards (Blood Hawk: Claw Rake + fly 6; Adult Green Dragon: Bite + fly 12)', () => {
    const hawk = fixtureMonster('blood-hawk', {});
    const fb = hawk.powers.map(flybyShape).find(Boolean);
    assert.deepEqual(fb, { inner: 'Claw Rake', squares: 6 });
    const dragon = fixtureMonster('adult-green-dragon', {});
    assert.deepEqual(dragon.powers.map(flybyShape).find(Boolean), { inner: 'Bite', squares: 12 });
  });

  it('a Blood Hawk beside a fighter: Flyby Attack — the claw, then up out of reach and away', () => {
    const hawk = fixtureMonster('blood-hawk', { maxHp: 40 });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      hawk,
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
    ] }));
    r.start();
    const s = step(r);
    assert.equal(s?.command.type, 'UsePower', JSON.stringify(s));
    const cmd = s!.command as Extract<Command, { type: 'UsePower' }>;
    assert.equal(cmd.options?.flight?.altitude, 2);
    r.d20(15);
    const events = r.do(cmd);
    assert.ok(evs(events, 'AttackResolved').some(a => a.targetId === 'hero'), 'the claw was made');
    assert.equal(r.at('flier').altitude, 2, 'up out of the reach-1 fighter');
    assert.ok(Math.max(Math.abs(r.at('flier').pos.x - 6), Math.abs(r.at('flier').pos.y - 5)) > 1, `and away (${JSON.stringify(r.at('flier').pos)})`);
    assert.equal(evs(events, 'OATaken').length, 0, 'no opportunity attack');
  });

  it('the engine takes the aimed flight as given (replays carry it in the command)', () => {
    const hawk = fixtureMonster('blood-hawk', { maxHp: 40 });
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      hawk, pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
    ] }));
    r.start();
    const flyby = r.at('flier').powers.find(p => flybyShape(p.def))!.def;
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'flier', powerId: flyby.id, targetIds: ['hero'], options: { flight: { to: { x: 2, y: 5 }, altitude: 3 } } } as Command);
    assert.deepEqual({ x: r.at('flier').pos.x, y: r.at('flier').pos.y, alt: r.at('flier').altitude }, { x: 2, y: 5, alt: 3 });
  });
});
